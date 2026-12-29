import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { sites } from './sites.mjs';

const script = await readFile(new URL('../aia.user.js', import.meta.url), 'utf8');
const engine = process.env.BROWSER === 'firefox' ? firefox : chromium;
let browser;
before(async () => { browser = await engine.launch(); });
after(async () => { await browser?.close(); });

// Real browser rendering and downloads with no site, account or network access.
async function fixture(t, site, body, { open = true, expose = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 1160, height: 820 }, acceptDownloads: true });
  // Firefox checks offline mode before Playwright route interception.
  if (engine === chromium) await page.context().setOffline(true);
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  const url = 'https://' + site;
  await page.context().route('**/*', route => {
    if (route.request().url().split('#')[0] !== url.split('#')[0]) {
      errors.push('Unexpected network call to ' + route.request().url());
      return route.abort();
    }
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body>' + body + '</body></html>',
    });
  });
  await page.goto(url);
  await page.evaluate(expose => {
    // Expose only this synthetic panel for Playwright locators.
    if (expose) {
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        return attach.call(this, this.id === 'aia-web-exporter' ? { mode: 'open' } : options);
      };
    }
    window.GM_registerMenuCommand = (label, action) => { window.openAIA = action; };
    for (const [host, name] of [[document, 'cookie'], [window, 'localStorage'], [window, 'sessionStorage']]) {
      Object.defineProperty(host, name, { get() { throw Error('unexpected access to ' + name); } });
    }
  }, expose);
  await page.addScriptTag({ content: script });
  const root = page.locator('#aia-web-exporter');
  const button = name => root.getByRole('button', { name, exact: true });
  const click = name => button(name).click();
  if (open) await click('导出');
  async function save(name = '下载对话') {
    const [download] = await Promise.all([page.waitForEvent('download'), click(name)]);
    assert.match(download.suggestedFilename(), /^aia-[\w.-]+\.(json|md)$/);
    return readFile(await download.path(), 'utf8');
  }
  const json = async name => {
    const data = JSON.parse(await save(name));
    assert.equal(data.format, 'aia.web.v1');
    assert.ok(Date.parse(data.exported_at));
    return data.conversations;
  };
  return { page, root, button, click, save, json };
}

for (const [name, site, question, answer] of sites) {
  test(site + ' recognises nested messages without duplicates', async t => {
    const host = site.split('/')[0];
    assert.ok(script.includes('@match        https://' + host + '/'));
    const { json } = await fixture(t, site, `
      <nav>${question}</nav><aside>${answer}</aside>
      <main>${question}${answer}</main>
      <form>${question}</form><div style="display:none">${answer}</div>
      <div contenteditable="true">${answer}</div><div aria-hidden="true">${question}</div>`);
    const [chat, ...rest] = await json();
    assert.equal(rest.length, 0);
    assert.equal(chat.provider, name);
    assert.equal(chat.host, host);
    assert.equal(chat.id, 'sample');
    assert.equal(chat.scope, 'page');
    assert.deepEqual(chat.messages.map(m => [m.role, m.text]), [['user', '问'], ['assistant', '答']]);
    assert.equal(chat.title, '问');
  });
}

test('page markup, URL secrets, controls and unselected prompts stay out of downloads', async t => {
  const { root, click, page, json, save } = await fixture(t, 'chat.deepseek.com/a/chat/s/demo?token=PRIVATE#PRIVATE', `
    <div data-role="user">PRIVATE &lt;img onerror=alert(1)&gt;</div>
    <div data-role="assistant" data-message-id="42">
      <time datetime="2026-01-02T12:03:00Z">PRIVATE</time><p>中文 😀 <strong>回答</strong> <a href="/?key=PRIVATE">来源</a></p><button>PRIVATE</button><span aria-hidden="true">PRIVATE</span><p>行内 <code>v[0]</code></p><pre><button>PRIVATE</button><code class="language-rust">fn run() {
    println!("\`\`\`");
}
</code></pre><table><tr><th>甲</th><th>乙</th></tr><tr><td>x|y</td><td>1</td></tr></table><p><span class="katex"><math><annotation encoding="application/x-tex">x^2</annotation></math><span class="katex-html">PRIVATE</span></span></p>
    </div>`);
  assert.equal(await root.locator('img').count(), 0);
  await root.getByLabel('选择第 1 条消息').uncheck();
  const [chat] = await json();
  assert.doesNotMatch(JSON.stringify(chat), /PRIVATE|onerror/);
  assert.equal(chat.scope, 'selection');
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].time, '2026-01-02T12:03:00Z');
  assert.equal(chat.messages[0].id, '42');
  const text = chat.messages[0].text;
  assert.ok(text.includes('中文 😀 **回答** 来源\n\n行内 `v[0]`'));
  assert.ok(text.includes('````rust\nfn run() {\n    println!("```");\n}\n````'));
  assert.ok(text.includes('| 甲 | 乙 |\n| --- | --- |\n| x\\|y | 1 |'));
  assert.ok(text.includes('$x^2$'));
  await root.getByLabel('对话标题').fill('借用与路径');
  await click('Markdown');
  const markdown = await save();
  assert.ok(markdown.startsWith('# 借用与路径\n\nDeepSeek'));
  assert.ok(markdown.includes('## DeepSeek · 2026-01-02T12:03:00Z'));
  assert.ok(markdown.includes(text));
  assert.doesNotMatch(markdown, /PRIVATE|onerror/);
  await page.keyboard.press('Escape');
  assert.equal(await root.locator('.panel').isVisible(), false);
});

test('unlisted hosts do not receive controls, even with matching content', async t => {
  const { root } = await fixture(t, 'www.kimi.com.example.test/chat/sample',
    '<main data-role="assistant">其他站点</main>', { open: false });
  assert.equal(await root.count(), 0);
});

test('no access to the closed panel from the page, menu works even without a mouse', async t => {
  const { page } = await fixture(t, 'www.doubao.com/chat/', '', { open: false, expose: false });
  const state = () => page.evaluate(() => {
    const host = document.querySelector('#aia-web-exporter');
    return [host.shadowRoot === null, document.activeElement === host];
  });
  assert.deepEqual(await state(), [true, false]);
  await page.evaluate(() => window.openAIA());
  assert.deepEqual(await state(), [true, true]);
});

test('manual excerpts, unsupported layout, narrow screen and fresh anonymous IDs', async t => {
  const { button, click, page, root, json } = await fixture(t, 'www.kimi.com/?sessionId=PRIVATE',
    '<main><p>你好</p><div>你好，有什么可以帮忙？</div></main>');
  await page.setViewportSize({ width: 320, height: 600 });
  assert.ok(await button('下载对话').isDisabled());
  assert.match(await root.locator('.empty').innerText(), /未识别到对话/);
  await click('手动摘录');
  await click('提问');
  assert.match(await root.locator('.notice').innerText(), /先在对话中选中/);
  for (const [tag, action] of [['p', '提问'], ['div', '回答']]) {
    await page.evaluate(tag => {
      const sel = window.getSelection();
      sel.selectAllChildren(document.querySelector('main ' + tag));
    }, tag);
    await click(action);
  }
  const [chat] = await json();
  assert.equal(chat.scope, 'selection');
  assert.equal(chat.title, '你好');
  assert.match(chat.id, /^local:/);
  assert.deepEqual(chat.messages, [
    { role: 'user', text: '你好' },
    { role: 'assistant', text: '你好，有什么可以帮忙？' },
  ]);
  assert.ok(await root.locator('.panel').evaluate(el => el.scrollWidth === el.clientWidth));
  await click('重新读取');
  assert.ok(await button('下载对话').isDisabled());
});

test('SPA queue to real Rust CLI, identical replays, new answer and offline restore', async t => {
  const { page, root, button, click, save } = await fixture(t, 'www.kimi.com/chat/first',
    '<main><div class="segment-user">Rust 语言</div><div class="segment-assistant">从所有权开始。</div></main>');
  await click('加入清单');
  await click('加入清单');
  assert.match(await root.locator('.notice').innerText(), /已经在清单中/);
  await click('关闭');
  await page.evaluate(() => {
    history.pushState({}, '', '/chat/second?token=PRIVATE');
    document.querySelector('.segment-user').textContent = '发送同一条消息两次';
    document.querySelector('.segment-assistant').textContent = '重复';
    document.querySelector('main').append(document.querySelector('.segment-assistant').cloneNode(true));
  });
  await click('导出');
  await root.getByLabel('全选消息').uncheck();
  assert.ok(await button('下载对话').isDisabled());
  await root.getByLabel('全选消息').check();
  await click('加入清单');
  await click('导出清单');
  const data = await save('下载 2 段对话');
  const chats = JSON.parse(data).conversations;
  assert.deepEqual(chats.map(c => c.id), ['first', 'second']);
  assert.deepEqual(chats[1].messages.map(m => m.text), ['发送同一条消息两次', '重复', '重复']);
  assert.doesNotMatch(data, /PRIVATE/);
  await click('Markdown');
  assert.ok((await save('下载 2 段对话')).includes('\n\n---\n\n# 发送同一条消息两次'));
  await click('移除第 1 段对话');
  await click('AIA JSON');
  const replay = await save('下载 1 段对话');
  assert.equal(JSON.parse(replay).conversations[0].id, 'second');
  await click('当前对话');
  await page.locator('.segment-assistant').last().evaluate(el => { el.textContent = '更正'; });
  await click('重新读取');
  const updated = await save();

  const dir = await mkdtemp(join(tmpdir(), 'aia-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const exe = process.env.AIA_BIN || fileURLToPath(new URL('../../target/debug/aia', import.meta.url));
  const run = (...args) => execFileSync(exe, ['--home', join(dir, 'data'), ...args], { cwd: dir, encoding: 'utf8' });
  await writeFile(join(dir, 'aia-001.json'), data);
  await writeFile(join(dir, 'aia-002.json'), replay);
  run('add', 'account', 'web', dir);
  assert.match(run('sync'), /seen=3 added=2/);
  await writeFile(join(dir, 'aia-003.json'), updated);
  assert.match(run('sync'), /seen=1 added=1 skipped=2/);
  assert.match(run('search', '更正'), /发送同一条消息两次/);
  assert.match(run('export', '--format', 'md'), /所有权/);
  assert.match(run('verify'), /ok 3 snapshots/);
  run('backup', 'copy.sqlite');
  const restored = (...args) => execFileSync(exe, ['--home', join(dir, 'offline'), ...args], { cwd: dir, encoding: 'utf8' });
  restored('restore', 'copy.sqlite');
  assert.equal(run('export', '--history'), restored('export', '--history'));
});

test('virtual scroll restores position, overlaps old windows and keeps repeated text', async t => {
  const { page, root, click, button, json } = await fixture(t, 'www.kimi.com/chat/long', `
    <main style="height:200px;overflow:auto;overflow-anchor:none">
      <div style="position:relative;height:800px" id="window"></div>
    </main>`, { open: false });
  await page.evaluate(() => {
    const box = document.querySelector('main');
    const viewport = document.querySelector('#window');
    const render = () => {
      const first = Math.floor(box.scrollTop / 100);
      viewport.replaceChildren();
      for (let i = first; i < Math.min(first + 4, 8); i++) {
        const item = document.createElement('div');
        item.className = i % 2 ? 'segment-assistant' : 'segment-user';
        item.style.cssText = `position:absolute;top:${i * 100}px;height:100px`;
        item.dataset.messageId = String(i);
        item.textContent = i % 2 ? '同一个回答' : '同一个问题';
        viewport.append(item);
      }
    };
    box.addEventListener('scroll', render);
    box.scrollTop = 600;
    render();
  });
  await click('导出');
  await click('扫描长对话');
  assert.ok(await button('下载对话').isDisabled());
  await button('取消扫描').waitFor({ state: 'detached', timeout: 15000 });
  assert.match(await root.locator('.notice').innerText(), /扫描到 8 条/);
  const [chat] = await json();
  assert.equal(chat.scope, 'scroll');
  assert.deepEqual(chat.messages.map(m => m.id), ['0', '1', '2', '3', '4', '5', '6', '7']);
  assert.equal(await page.locator('main').evaluate(el => el.scrollTop), 600);
});

test('cancelling, changing routes or encountering a gap never overwrites the old preview', async t => {
  const { page, root, click, button, json } = await fixture(t, 'chat.deepseek.com/a/chat/s/old', `
    <main style="height:180px;overflow:auto">
      <div style="height:600px"></div>
      <div data-role="user" style="height:180px">旧内容</div>
    </main>`, { open: false });
  await page.locator('main').evaluate(el => { el.scrollTop = 600; });
  await click('导出');
  await click('扫描长对话');
  await click('取消扫描');
  await button('取消扫描').waitFor({ state: 'detached' });
  assert.match(await root.locator('.notice').innerText(), /已取消/);
  await click('扫描长对话');
  await page.evaluate(() => history.pushState({}, '', '/a/chat/s/other'));
  await button('取消扫描').waitFor({ state: 'detached' });
  assert.match(await root.locator('.notice').innerText(), /页面已切换/);
  await page.evaluate(() => {
    history.pushState({}, '', '/a/chat/s/old');
    const box = document.querySelector('main');
    box.addEventListener('scroll', () => {
      box.querySelector('[data-role]').textContent = box.scrollTop < 580 ? '无法连接' : '旧内容';
    });
  });
  await click('扫描长对话');
  await button('取消扫描').waitFor({ state: 'detached' });
  assert.match(await root.locator('.notice').innerText(), /无法衔接/);
  const [original] = await json();
  assert.equal(original.id, 'old');
  assert.equal(original.scope, 'page');
  assert.equal(original.messages[0].text, '旧内容');
});

test('sidebar collection opens only chosen same-origin chats and waits for stable answers', async t => {
  const { page, click, button, root, json } = await fixture(t, 'www.kimi.com/chat/original', `
    <aside>
      <a href="/chat/c123?key=PRIVATE">第一次</a>
      <a href="/chat/c123">重复链接</a>
      <a href="/chat/c456">第二次</a>
      <a href="/chat/c789">未选择</a>
      <a href="/share/c111">分享链接</a>
      <a href="https://www.kimi.com.example.test/chat/c222">外站</a>
      <a href="/chat/c333" style="display:none">隐藏链接</a>
      <a href="/chat/c444" download>不是会话</a>
      <a href="javascript:void(0)">脚本</a>
      <a href="/chat/c555#token=PRIVATE">非普通地址</a>
    </aside>
    <main><div class="segment-assistant"><a href="/chat/c900">正文</a></div></main>`);
  const visits = [];
  await page.context().route('**/*', route => {
    visits.push(route.request().url());
    const id = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <main><div class="segment-user">提问 ${id}</div><div class="segment-assistant">等待中</div></main>
      <script>setTimeout(() => { document.querySelector('.segment-assistant').textContent = '回答完成'; }, 600)</script>
    ` });
  });
  await click('侧栏历史');
  assert.equal(await root.locator('.list input').count(), 3);
  assert.ok(await button('读取并加入清单').isDisabled());
  await root.getByLabel('选择 第一次').check();
  await root.getByLabel('选择 第二次').check();
  assert.deepEqual(visits, []);
  await click('读取并加入清单');
  await button('停止读取').waitFor({ state: 'hidden', timeout: 20000 });
  assert.match(await root.locator('.notice').innerText(), /成功读取 2 \/ 2/);
  assert.deepEqual(visits, ['https://www.kimi.com/chat/c123', 'https://www.kimi.com/chat/c456']);
  await click('返回清单');
  const items = await json('下载 2 段对话');
  assert.deepEqual(items.map(c => c.id), ['c123', 'c456']);
  assert.deepEqual(items.map(c => c.title), ['提问 c123', '提问 c456']);
  assert.ok(items.every(c => c.messages[1].text === '回答完成'));
  assert.doesNotMatch(JSON.stringify(items), /PRIVATE|正文|等待中/);
  assert.equal(page.url(), 'https://www.kimi.com/chat/original');
});

test('a login redirect stops the batch without losing a completed chat', async t => {
  const { page, click, button, root, json } = await fixture(t, 'chat.deepseek.com/a/chat/s/current',
    '<nav><a href="/a/chat/s/id111">一</a><a href="/a/chat/s/id222">二</a><a href="/a/chat/s/id333">三</a></nav>');
  const visits = [];
  await page.context().route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    visits.push(path);
    if (path.endsWith('id222')) return route.fulfill({
      contentType: 'text/html', body: "<script>location.replace('/login')</script>",
    });
    return route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<div class="fbb737a4">提问</div><div class="ds-markdown">回答</div>' });
  });
  await click('侧栏历史');
  await root.getByLabel(/选择全部/).check();
  await click('读取并加入清单');
  await button('停止读取').waitFor({ state: 'hidden', timeout: 12000 });
  assert.match(await root.locator('.notice').innerText(), /页面发生跳转.*成功读取 1 \/ 3/);
  assert.deepEqual(visits, ['/a/chat/s/id111', '/a/chat/s/id222', '/login']);
  await click('返回清单');
  const items = await json('下载 1 段对话');
  assert.deepEqual(items.map(c => c.id), ['id111']);
});

test('a blocked popup and cancellation are recoverable', async t => {
  const { page, root, click, button } = await fixture(t, 'www.kimi.com/chat/c123',
    '<aside><a href="/chat/c456">历史</a></aside>');
  await page.context().route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await click('侧栏历史');
  await root.getByLabel('选择 历史').check();
  await page.evaluate(() => {
    const open = window.open;
    window.open = () => { window.open = open; return null; };
  });
  await click('读取并加入清单');
  assert.match(await root.locator('.notice').innerText(), /浏览器阻止/);
  await click('读取并加入清单');
  await click('停止读取');
  await button('停止读取').waitFor({ state: 'hidden' });
  assert.match(await root.locator('.notice').innerText(), /已停止读取.*成功读取 0 \/ 1/);
  assert.ok(await button('读取并加入清单').isEnabled());
});

test('identical alternating messages without site IDs are distinguished by scroll position', async t => {
  const { page, click, root, button, json } = await fixture(t, 'www.kimi.com/chat/c123', `
    <main style="height:400px;overflow:auto;overflow-anchor:none">
      <div style="position:relative;height:1400px" id="window"></div>
    </main>`, { open: false });
  await page.evaluate(() => {
    const box = document.querySelector('main');
    const viewport = document.querySelector('#window');
    const render = () => {
      const first = Math.floor(box.scrollTop / 100);
      viewport.replaceChildren();
      for (let i = first; i < Math.min(first + 6, 14); i++) {
        const el = document.createElement('div');
        el.className = i % 2 ? 'segment-assistant' : 'segment-user';
        el.style.cssText = `position:absolute;top:${i * 100}px;height:100px`;
        el.textContent = i % 2 ? '回答' : '提问';
        viewport.append(el);
      }
    };
    box.addEventListener('scroll', render);
    box.scrollTop = 1000;
    render();
  });
  await click('导出');
  await click('扫描长对话');
  await button('取消扫描').waitFor({ state: 'detached', timeout: 15000 });
  assert.match(await root.locator('.notice').innerText(), /扫描到 14 条/);
  const [chat] = await json();
  assert.equal(chat.messages.length, 14);
});

test('lazy loading prepends messages without restoring deselected text or dropping custom titles', async t => {
  const { page, click, root, button, json } = await fixture(t, 'www.doubao.com/code/chat/d123', `
    <main style="height:180px;overflow:auto;overflow-anchor:none">
      <div data-role="user" style="height:180px">PRIVATE</div>
      <div data-role="assistant" style="height:180px">回复</div>
    </main>`, { open: false });
  await page.evaluate(() => {
    const box = document.querySelector('main');
    box.scrollTop = 180;
    box.addEventListener('scroll', () => {
      if (box.scrollTop || box.childElementCount > 2) return;
      const previous = document.createElement('div');
      previous.dataset.role = 'user';
      previous.textContent = '更早的问题';
      previous.style.height = '180px';
      setTimeout(() => box.prepend(previous), 300);
    });
  });
  await click('导出');
  await root.getByLabel('选择第 1 条消息').uncheck();
  await root.getByLabel('对话标题').fill('我的笔记');
  await click('扫描长对话');
  await button('取消扫描').waitFor({ state: 'detached', timeout: 15000 });
  const [chat] = await json();
  assert.equal(chat.id, 'd123');
  assert.equal(chat.title, '我的笔记');
  assert.equal(chat.scope, 'selection');
  assert.deepEqual(chat.messages.map(m => m.text), ['更早的问题', '回复']);
  assert.doesNotMatch(JSON.stringify(chat), /PRIVATE/);
  assert.equal(await page.locator('main').evaluate(el => el.scrollTop), 360);
});

test('legacy chatglm cid, site title and manual preview refresh across routes', async t => {
  const { page, click, json, root } = await fixture(t, 'chatglm.cn/main/alltools?cid=legacy123&sessionId=PRIVATE', `
    <title>保留标题 - 智谱清言</title>
    <div class="conversation question"><div class="question-txt">原问题</div></div>
    <div class="conversation answer"><div class="markdown-body"><h2>答案</h2><p>正文</p></div></div>`);
  const [chat] = await json();
  assert.equal(chat.id, 'legacy123');
  assert.equal(chat.title, '保留标题');
  assert.ok(chat.messages[1].text.startsWith('## 答案\n\n正文'));
  assert.doesNotMatch(JSON.stringify(chat), /PRIVATE/);
  await click('加入清单');
  await click('导出清单');
  await root.locator('summary').click();
  assert.ok((await root.locator('.queued').innerText()).includes('原问题'));
  await page.evaluate(() => {
    history.pushState({}, '', '/chat/agent/new456');
    document.title = '新标题 - 智谱清言';
    document.querySelector('.question-txt').textContent = '新问题';
  });
  await click('当前对话');
  const [next] = await json();
  assert.equal(next.id, 'new456');
  assert.equal(next.title, '新标题');
  assert.equal(next.messages[0].text, '新问题');
});
