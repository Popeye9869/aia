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
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  const url = 'https://' + site;
  await page.route('**/*', route => {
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
  test(name + ' recognises nested messages without duplicates', async t => {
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
