// ==UserScript==
// @name         AIA · AI 对话导出
// @namespace    https://github.com/Popeye9869/aia
// @author       AIA contributors
// @version      0.3.0
// @description  在本地预览、选择和导出 AI 对话。支持 Markdown 和可直接导入 AIA 的 JSON。
// @license      Apache-2.0
// @homepageURL  https://github.com/Popeye9869/aia/tree/main/browser
// @match        https://chat.deepseek.com/*
// @match        https://www.doubao.com/*
// @match        https://doubao.com/*
// @match        https://www.kimi.com/*
// @match        https://kimi.com/*
// @match        https://kimi.moonshot.cn/*
// @match        https://www.qianwen.com/*
// @match        https://qianwen.com/*
// @match        https://qianwen.aliyun.com/*
// @match        https://tongyi.aliyun.com/qianwen*
// @match        https://www.tongyi.com/qianwen*
// @match        https://www.tongyi.com/chat*
// @match        https://chat.qwen.ai/*
// @match        https://yuanbao.tencent.com/*
// @match        https://chatglm.cn/*
// @match        https://www.chatglm.cn/*
// @match        https://agentmore.chatglm.cn/*
// @match        https://chat.z.ai/*
// @match        https://wenxin.baidu.com/*
// @match        https://yiyan.baidu.com/*
// @match        https://chat.baidu.com/*
// @match        https://xinghuo.xfyun.cn/*
// @match        https://ima.qq.com/*
// @match        https://chat.sensetime.com/*
// @match        https://agent.minimax.cn/*
// @match        https://agent.minimaxi.com/*
// @match        https://work.n.cn/*
// @match        https://www.n.cn/*
// @match        https://metaso.cn/*
// @run-at       document-idle
// @noframes
// @grant        GM_registerMenuCommand
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self || location.protocol !== 'https:') return;

  // Each site specifies the message wrappers, optional inner content and
  // conversation routes. A selector for a wrapper must identify ONE speaker.
  const providers = [
    {
      key: 'deepseek', name: 'DeepSeek', hosts: ['chat.deepseek.com'],
      route: /^\/(?:a\/chat\/s|chat)\/([\w-]+)\/?$/,
      sidebar: '.ds-scroll-area:not(:has(.ds-message))',
      user: '.fbb737a4, .ds-message:has(.fbb737a4), .ds-message:not(:has(.ds-markdown))',
      assistant: '.ds-message:has(.ds-markdown), .ds-markdown',
      question: '.fbb737a4',
      answer: '.ds-markdown',
    },
    {
      key: 'doubao', name: '豆包', hosts: ['www.doubao.com', 'doubao.com'],
      route: /^\/(?:code\/)?chat\/([\w-]+)\/?$/,
      user: '[data-testid="send_message"], [data-message-id].justify-end, [data-message-id]:has([data-testid="send_message"]), [data-message-id]:has(.bg-g-send-msg-bubble-bg)',
      assistant: '[data-testid="receive_message"], [data-message-id]:has(.flow-markdown-body), [data-message-id]:has([data-testid="receive_message"]), .flow-markdown-body',
      question: '[data-testid="message_text_content"], [class*="message-text-"], .bg-g-send-msg-bubble-bg',
      answer: '[data-testid="message_text_content"], .flow-markdown-body, [class*="markdownContent-"]',
    },
    {
      key: 'kimi', name: 'Kimi', hosts: ['www.kimi.com', 'kimi.com', 'kimi.moonshot.cn'],
      route: /^\/(?:chat|conversation)\/([\w-]+)\/?$/,
      user: '.segment-user, .user-content, .chat-content-item-user, .message-block.user',
      assistant: '.segment-assistant, .chat-content-item-assistant, .message-block.assistant, .ai-message, .segment-container:not(:has(.user-content)):has(.markdown)',
      question: '.user-content, .segment-content-box',
      answer: '.segment-content-box, .markdown, .segment-code',
    },
    {
      key: 'qianwen', name: '千问',
      hosts: ['www.qianwen.com', 'qianwen.com', 'qianwen.aliyun.com', 'tongyi.aliyun.com', 'www.tongyi.com'],
      route: /^\/(?:qianwen\/)?(?:chat|c|session)\/([\w-]+)\/?$/,
      user: '.chat-question-card-wrap, .chat-question-wrap, .message-card-wrap.question, .question-text-card, .questionItem, [class*="questionItem-"]',
      assistant: '.chat-answers-card-wrap, .message-card-wrap.answer, .answer-common-card, .answerItem, [class*="answerItem-"]',
      question: '.question-text-card, .question-markdown',
      answer: '.qk-markdown, .qk-markdown-react, #qk-markdown-react, .markdown-body, [class*="markdown-content-"]',
    },
    {
      key: 'qwen', name: 'Qwen', hosts: ['chat.qwen.ai'],
      route: /^\/(?:c|chat)\/([\w-]+)\/?$/,
      user: '.qwen-chat-message-user, .chat-user, .message.user, .user-content, [id^="user-message-"]',
      assistant: '.qwen-chat-message-assistant, .chat-assistant, .message.assistant, [id^="response-message-"], .qwen-markdown',
      question: '.message-content, .user-message-content, .user-content',
      answer: '.qwen-markdown, .markdown-body, .message-content',
    },
    {
      key: 'yuanbao', name: '腾讯元宝', hosts: ['yuanbao.tencent.com'],
      // /chat/<agent> is the home screen. Only the next component is the chat ID.
      route: /^\/chat\/[\w-]+\/([\w-]+)\/?$/,
      user: '.agent-chat__list__item--human, .agent-chat__bubble--human, .agent-chat__conv--human',
      assistant: '.agent-chat__list__item--ai, .agent-chat__bubble--ai, .agent-chat__conv--ai',
      question: '.hyc-content-text',
      answer: '.hyc-content-md, .hyc-common-markdown, .hyc-content-text',
    },
    {
      key: 'chatglm', name: '智谱清言', hosts: ['chatglm.cn', 'www.chatglm.cn', 'agentmore.chatglm.cn'],
      route: /^\/(?:main\/[\w-]+|chat\/[\w-]+|conversation)\/([\w-]+)\/?$/,
      queryIDs: ['cid'],
      user: '.user-message-item, .conversation.question, .question-txt, .message.user, .user-bubble',
      assistant: '.assistant-message-item, .conversation.answer, [class*="answer-content-wrap"], .message.assistant, .chat-message .markdown-body',
      question: '.user-message-item__text-content, .question-txt, .question-text-style',
      answer: '[class*="answer-content-wrap"], .markdown-body, .md-body',
    },
    {
      key: 'zai', name: 'Z.ai', hosts: ['chat.z.ai'],
      route: /^\/(?:c|chat)\/([\w-]+)\/?$/,
      user: '.user-message',
      assistant: '.chat-assistant',
      question: '.user-message-content, .whitespace-pre-wrap',
      answer: '.markdown-prose, .chat-markdown',
    },
    {
      key: 'wenxin', name: '文心', hosts: ['wenxin.baidu.com', 'yiyan.baidu.com'],
      route: /^\/(?:chat|conversation|dialog|search)\/([\w-]+)\/?$/,
      user: '[class*="_c-ask_"], [class*="_right-bubble_"], .question-text, .user-msg, .cs-question-bubble, .cs-question-pure-text',
      assistant: '[class*="_c-answer_"], [class*="_left-bubble_"], .answer-content, .bot-msg, .answer-container, .cs-answer-container',
      question: '[class*="_ask-content_"], [class*="_query-fold-content_"], .cs-question-pure-text',
      answer: '.cosd-markdown-content, [class*="_c-markdown-content_"], [class*="_markdown-content_"], .markdown-body',
    },
    {
      key: 'baidu', name: '百度文心助手', hosts: ['chat.baidu.com'],
      route: /^\/(?:search|chat)\/([\w-]+)\/?$/,
      user: '.cs-question-bubble, .cs-question-pure-text, [class*="_question-container_"]',
      assistant: '.cs-answer-container, .answer-container, .chat-search-answer-generate-item, .chat-search-history-answer, [class*="_answer-container_"]',
      question: '.cs-question-pure-text',
      answer: '.cosd-markdown-content, .cosd-markdown, .markdown-body',
    },
    {
      key: 'xinghuo', name: '讯飞星火', hosts: ['xinghuo.xfyun.cn'],
      route: /^\/(?:desk|chat)\/([\w-]+)\/?$/,
      user: '[class*="_content_user__"], [class*="conversation_userBubble__"], [class*="share_question_row__"], .conversation-card-question',
      assistant: '[class*="_content_gpt__"], [class*="share_answer_row__"], .conversation-card-answer',
      answer: '.markdown-body',
    },
    {
      key: 'ima', name: '腾讯 ima', hosts: ['ima.qq.com'],
      route: /^\/(?:chat|conversation)\/([\w-]+)\/?$/,
      user: '[class*="userBubbleWrap"], [class*="userBubbleContainer"], [class*="_userBubble_"], [class*="_mobileUserBubbleWrap_"]',
      assistant: '[class*="_aiBubbleWrap_"], [class*="_aiBubble_"], [class*="_aiContainer_"]',
      question: '[class*="_mainContent_"], [class*="_userGeneralBubble_"], [class*="chatMainBubble"]',
      answer: '[class*="_markdown_"], [class*="_answerMarkdown_"], [class*="_mobileH5Markdown_"]',
    },
    {
      key: 'sensetime', name: '商量', hosts: ['chat.sensetime.com'],
      route: /^\/(?:chat|conversation)\/([\w-]+)\/?$/,
      user: '[class*="PopUser_question-text__"]',
      assistant: '[class*="PopAI_mainContent__"], [class*="content_realContent__"]',
      answer: '[class*="content_realContent__"]',
    },
    {
      key: 'minimax', name: 'MiniMax', hosts: ['agent.minimax.cn', 'agent.minimaxi.com'],
      route: /^\/(?:chat|task|agent)\/([\w-]+)\/?$/,
      user: '.message-container-user-text, .mavis-user-message-bubble',
      assistant: '.mavis-assistant-reading-row, .bunny-assistant-bubble, .mavis-answer-flow, .message-container-chat-content .matrix-markdown',
      question: '.message-container-user-text',
      answer: '.matrix-markdown, .desktop-text-markdown-body',
    },
    {
      key: 'nami', name: '纳米 Work', hosts: ['work.n.cn', 'www.n.cn'],
      route: /^\/(?:chat|task|conversation)\/([\w-]+)\/?$/,
      user: '.chat-user-query-message, .share-user-msg, .chat-user-query-body',
      assistant: '.share-assistant-bubbles, .share-assistant-bubble, .chat-thread .markdown-body',
      question: '.chat-user-query-body',
      answer: '.share-assistant-bubble, .markdown-body',
    },
    {
      key: 'metaso', name: '秘塔 AI 搜索', hosts: ['metaso.cn'],
      route: /^\/(?:search|chat)\/([\w-]+)\/?$/,
      user: '[class*="search-title_result-title__"]',
      assistant: '[class*="Search_search-result__"] .markdown-content, [class*="Search_search-result__"] .markdown-body, .result-responsive-layer .markdown-body',
      answer: '.markdown-body',
    },
  ];
  const site = providers.find(p => p.hosts.includes(location.hostname));
  if (!site) return;

  // Keep the export a projection of rendered text. Never serialize HTML, href,
  // image sources, page state or authentication material.
  const ignore = [
    'script, style, noscript, template, svg, canvas, iframe, audio, video, time[datetime]',
    'nav, aside, form, textarea, input, select, button, [contenteditable="true"]',
    '[role="button"], [role="toolbar"], [role="navigation"], [role="menu"]',
    '[hidden], [aria-hidden="true"], [inert], [data-testid="chat_input"]',
    '.ds-icon-button, .ds-button, .ds-icon, .ds-markdown-code-header, .md-code-block-banner',
    '.segment-user-actions, .segment-assistant-actions, .segment-code-header, .segment-feedback',
    '.hyc-common-markdown__code__hd, .agent-chat__toolbar, .answer-meta',
    '.cosd-markdown-clone, .cosd-markdown-table-header-right, .cosd-markdown-code-copy-tip',
    '[class*="content_gpt_bottom__"], [class*="edit_question__"], [class*="_query-fold-btn_"]',
    '.katex-html, .hljs-ln-numbers, .line-numbers-rows, .copy-code-button, .code-header',
  ].join(', ');
  const invisible = el => {
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden' || style.contentVisibility === 'hidden';
  };

  function visible(el) {
    if (el.closest(ignore)) return false;
    for (let p = el; p; p = p.parentElement) if (invisible(p)) return false;
    return true;
  }

  function outermost(root, selector) {
    const found = [...root.querySelectorAll(selector)].filter(visible);
    const set = new Set(found);
    return found.filter(el => {
      for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
        if (set.has(p)) return false;
      }
      return true;
    });
  }

  function fence(text, min) {
    // Code can itself contain Markdown fences.
    let length = min;
    for (const run of text.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1);
    return '`'.repeat(length);
  }

  function codeBlock(el) {
    const code = el.querySelector('code') || el;
    const language = code.className.match?.(/(?:language-|lang-)([\w+#.-]+)/i)?.[1]
      || el.dataset.language || el.closest('.segment-code')?.querySelector('.segment-code-lang')?.textContent?.trim();
    const lang = /^[\w.+#-]{1,32}$/.test(language || '') ? language : '';
    const text = render(code, true).replace(/\n$/, '');
    if (!text.trim()) return '';
    const ticks = fence(text, 3);
    return `\n${ticks}${lang}\n${text}\n${ticks}\n`;
  }

  function table(el) {
    const rows = [...el.rows].filter(visible).map(row =>
      [...row.cells].filter(visible).map(cell =>
        render(cell).trim().replace(/\|/g, '\\|').replace(/\n+/g, ' / ')));
    const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
    if (!width) return '';
    rows.splice(1, 0, Array(width).fill('---'));
    return '\n' + rows.map(row => {
      while (row.length < width) row.push('');
      return '| ' + row.join(' | ') + ' |';
    }).join('\n') + '\n';
  }

  function render(node, literal = false, wrapper = false) {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(ignore) || invisible(node)) return '';
    const tag = node.tagName;
    if (tag === 'BR') return '\n';
    if (!literal) {
      if (tag === 'PRE') return codeBlock(node);
      if (tag === 'TABLE') return table(node);
      if (tag === 'IMG') return node.alt ? '[图片：' + node.alt + ']' : '[图片]';
      if (node.classList.contains('katex')) {
        const tex = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
        if (tex) return '$' + tex + '$';
      }
    }
    const text = [...node.childNodes].map(n => render(n, literal)).join('');
    if (literal) return text;
    const body = text.trim();
    if (!body) return '';
    if (tag === 'CODE') {
      const ticks = fence(text, 1);
      return ticks + (text.startsWith('`') || text.endsWith('`') ? ' ' + text + ' ' : text) + ticks;
    }
    if (!wrapper && /^H[1-6]$/.test(tag)) return '\n' + '#'.repeat(Number(tag[1])) + ' ' + body + '\n';
    if (tag === 'STRONG' || tag === 'B') return '**' + body + '**';
    if (tag === 'EM' || tag === 'I') return '*' + body + '*';
    if (tag === 'BLOCKQUOTE') return '\n' + body.replace(/^/gm, '> ') + '\n';
    if (tag === 'LI') {
      const list = node.parentElement;
      const prefix = list.tagName === 'OL' ? (list.start + [...list.children].indexOf(node)) + '. ' : '- ';
      return '\n' + prefix + body.replace(/\n+/g, '\n  ');
    }
    if (['P', 'UL', 'OL', 'DIV', 'SECTION', 'ARTICLE'].includes(tag)) return '\n' + body + '\n';
    return text;
  }

  function textFrom(el, selector) {
    const parts = selector ? outermost(el, selector) : [];
    return (parts.length ? parts : [el]).map(part => render(part, false, true).trim()).filter(Boolean).join('\n\n');
  }

  const roleSelector = role => [
    `[data-message-author-role="${role}"]`, `[data-author="${role}"]`, `[data-role="${role}"]`,
    `.${role}-message`, `.message-${role}`,
  ].join(', ');
  const human = roleSelector('user');
  const ai = roleSelector('assistant');
  const bubbles = [site.user, site.assistant, human, ai].join(', ');
  const safeID = str => /^[\w.-]{1,180}$/.test(str || '') && !/^(?:new|index|home|history|workbench|default|undefined|null|\.+)$/i.test(str);

  function readPage(doc = document) {
    let skipped = 0;
    const rows = [];
    for (const el of outermost(doc, bubbles)) {
      // Do not infer the speaker from odd/even order. A window may start
      // mid-answer or contain multiple consecutive messages by one speaker.
      const user = el.matches(human) || (!el.matches(ai) && el.matches(site.user));
      const text = textFrom(el, user ? site.question : site.answer);
      if (!text) { skipped++; continue; }
      const message = { role: user ? 'user' : 'assistant', text };
      const id = el.closest('[data-message-id]')?.dataset.messageId || el.dataset.msgId;
      if (safeID(id)) message.id = id;
      const time = el.querySelector('time[datetime]')?.dateTime;
      if (time && /^\d{4}-\d\d-\d\d[T \d:.+Z-]*$/.test(time)) message.time = time;
      rows.push({ el, message });
    }
    return { rows, skipped };
  }

  function routeID(url) {
    const paths = [url.pathname];
    const hashRoute = url.hash.match(/^#!?(\/[^?]*)/);
    if (hashRoute) paths.unshift(hashRoute[1]);
    for (const path of paths) {
      const id = path.match(site.route)?.[1];
      if (safeID(id)) return id;
    }
    for (const key of [...(site.queryIDs || []), 'conversationId', 'conversation_id', 'chatId', 'chat_id']) {
      const id = url.searchParams.get(key);
      if (safeID(id)) return id;
    }
    return null;
  }

  function pageID(rows) {
    const id = routeID(new URL(location.href));
    if (id) return id;
    const domID = rows[0]?.el.closest('[data-conversation-id], [data-chat-id]')?.dataset;
    if (safeID(domID?.conversationId)) return domID.conversationId;
    if (safeID(domID?.chatId)) return domID.chatId;
    // Some sites don't identify a chat in the URL. Reuse a local identifier
    // only while the same first bubble is still mounted, never across accounts.
    const first = rows[0];
    if (!first) return null;
    const prior = localIDs.get(first.el);
    if (prior?.text === first.message.text) return prior.id;
    const local = 'local:' + crypto.randomUUID();
    localIDs.set(first.el, { id: local, text: first.message.text });
    return local;
  }
  const localIDs = new WeakMap();

  function titleExcerpt(messages) {
    const subject = (messages.find(m => m.role === 'user') || messages[0])?.text || '';
    return [...subject.replace(/\s+/g, ' ').trim()].slice(0, 60).join('');
  }

  function titleFor(messages, doc) {
    const heading = outermost(doc, '[data-testid="conversation_title"], .hyc-page-title, .chat-header .chat-title, .conversation-title[aria-current="true"]')[0];
    const title = doc.title.match(/^(.+?)\s+[-|–—]\s+(?:DeepSeek|豆包|Kimi(?: AI)?|千问|通义千问|Qwen|腾讯元宝|智谱清言|Z\.ai|文心一言|文心|讯飞星火|ima|商量|MiniMax|秘塔AI搜索)$/i);
    return heading?.innerText?.replace(/\s+/g, ' ').trim() || title?.[1]?.trim() || titleExcerpt(messages);
  }

  function toChat(rows, scope = 'page', id = pageID(rows)) {
    const messages = rows.map(row => row.message);
    return {
      provider: site.key, host: location.hostname, id,
      title: titleFor(messages, rows[0]?.el.ownerDocument || document), scope, messages,
    };
  }

  // Only explicit choices from a site's own rendered history. Do not follow
  // links from chat text, external origins, share pages or arbitrary queries.
  function historyLinks() {
    const sidebar = 'aside, nav, [role="navigation"], [class*="sidebar" i], [class*="history" i], [data-testid*="conversation-list"]';
    const links = new Map();
    for (const link of document.querySelectorAll('a[href]')) {
      if (!link.closest(sidebar) && !(site.sidebar && link.closest(site.sidebar))) continue;
      if (link.closest(bubbles + ', article, [contenteditable="true"], [hidden], [aria-hidden="true"]')) continue;
      if (!link.getClientRects().length || invisible(link) || link.hasAttribute('download')) continue;
      let url;
      try { url = new URL(link.href); } catch { continue; }
      if (url.origin !== location.origin || url.username || url.password || url.hash) continue;
      const id = url.pathname.match(site.route)?.[1];
      if (!safeID(id) || (!/\d/.test(id) && id.length < 12) || links.has(id)) continue;
      if (/\/(delete|clear|share|export|logout|archive|new|create)\//i.test(url.pathname)) continue;
      const title = link.innerText.replace(/\s+/g, ' ').trim() || id;
      links.set(id, { id, title, path: url.pathname });
    }
    return [...links.values()];
  }

  // Reuse a single browser tab. Never follow up a redirect or take over a tab
  // navigated by the user. Wait for the question/answer pair to stop changing.
  async function readHistoryTab(tab, link, previous, signal) {
    const started = Date.now();
    const parentURL = location.href;
    let snapshot = '', lastUpdate = started;
    while (Date.now() - started < 18000) {
      await new Promise(resolve => setTimeout(resolve, 400));
      if (signal.aborted || parentURL !== location.href) throw new Error('已停止读取');
      if (tab.closed) throw new Error('读取标签页已关闭');
      const doc = tab.document;
      if (doc === previous) continue;
      if (tab.location.origin !== location.origin || tab.location.pathname !== link.path) {
        throw new Error('页面发生跳转，已停止读取');
      }
      if (doc.readyState === 'loading') continue;
      const { rows, skipped } = readPage(doc);
      const ready = !skipped && rows.some(r => r.message.role === 'user') &&
        rows.some(r => r.message.role === 'assistant') &&
        !rows.some(r => r.el.closest('[data-is-streaming="true"], [aria-busy="true"]'));
      if (!ready) { snapshot = ''; continue; }
      const now = JSON.stringify(rows.map(r => r.message));
      if (now !== snapshot) {
        snapshot = now;
        lastUpdate = Date.now();
      } else if (Date.now() - lastUpdate >= 1200) {
        return toChat(rows, 'page', link.id);
      }
    }
    return null;
  }

  function asMarkdown(chats) {
    return chats.map(chat => {
      const lines = ['# ' + chat.title, '', `${site.name} · ${chat.host} · ${chat.messages.length} 条消息`];
      for (const msg of chat.messages) {
        lines.push('', '## ' + (msg.role === 'user' ? '我' : site.name) + (msg.time ? ' · ' + msg.time : ''), '', msg.text);
      }
      return lines.join('\n');
    }).join('\n\n---\n\n') + '\n';
  }

  function download(chats, format) {
    const now = new Date().toISOString();
    const data = format === 'md' ? asMarkdown(chats)
      : JSON.stringify({ format: 'aia.web.v1', exported_at: now, conversations: chats }, null, 2) + '\n';
    const type = format === 'md' ? 'text/markdown' : 'application/json';
    const file = URL.createObjectURL(new Blob([data], { type: type + ';charset=utf-8' }));
    const link = document.createElement('a');
    link.href = file;
    link.download = `aia-${now.replace(/[:.]/g, '-')}-${site.key}.${format}`;
    root.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(file), 30000);
  }

  // Older messages may be prepended, or the entire visible window may be
  // recycled. Match only consecutive overlapping rows, never a global Set
  // of texts: identical questions can be asked twice.
  const sameMessage = (a, b) => a.role === b.role && a.text === b.text &&
    (!a.id || !b.id || a.id === b.id);

  function prepend(older, newer) {
    if (!newer.length) return older;
    let overlap = 0;
    for (let n = Math.min(older.length, newer.length); n > 0; n--) {
      let i = 0;
      while (i < n && sameMessage(older[older.length - n + i].message, newer[i].message)) i++;
      if (i !== n) continue;
      const first = older[older.length - n];
      if ((first.message.id && first.message.id === newer[0].message.id) ||
          Math.abs(first.position - newer[0].position) < 2) {
        return [...older.slice(0, older.length - n), ...newer];
      }
      // Repeated text without a stable row ID may match at multiple offsets.
      overlap = overlap ? -1 : n;
    }
    if (overlap > 0) return [...older.slice(0, older.length - overlap), ...newer];
    throw new Error('两屏消息无法衔接，已保留原预览。请等页面加载完成后重试。');
  }

  function windowOffset(rows, messages, start = 0) {
    for (let i = start; i <= rows.length - messages.length; i++) {
      if (messages.every((m, j) => sameMessage(m, rows[i + j].message))) return i;
    }
    return -1;
  }

  function viewport(rows) {
    for (let el = rows[0].el.parentElement; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && el.clientHeight &&
          /auto|scroll|overlay/.test(getComputedStyle(el).overflowY) &&
          rows.every(row => el.contains(row.el))) return el;
    }
    return document.scrollingElement;
  }

  async function scan(signal, progress) {
    const start = readPage();
    if (!start.rows.length) throw new Error('没有找到消息，请先打开对话。');
    const url = location.href;
    const box = viewport(start.rows);
    const reverse = getComputedStyle(box).flexDirection === 'column-reverse';
    const top = box.scrollTop;
    const height = box.scrollHeight;
    const range = () => box.scrollHeight - box.clientHeight;
    const move = y => box.scrollTo({ top: y, behavior: 'instant' });
    const position = () => box === document.scrollingElement ? 0 : box.getBoundingClientRect().top;
    const check = () => {
      if (signal.aborted) throw new Error('已取消扫描，原预览未变。');
      if (!box.isConnected || url !== location.href) throw new Error('页面已切换，请重新读取当前对话。');
    };
    const pause = async ms => {
      await new Promise(resolve => setTimeout(resolve, ms));
      check();
    };
    let result = [];
    let skipped = 0;
    let steady = 0;
    try {
      move(reverse ? 0 : range());
      for (let step = 0; step < 160; step++) {
        await pause(steady ? 550 : 260);
        let page = readPage();
        if (!page.rows.length) {
          await pause(800);
          page = readPage();
        }
        check();
        if (!page.rows.length) throw new Error('消息尚未加载，已保留原预览。');
        const y = box.scrollTop;
        const offset = position();
        for (const row of page.rows) row.position = row.el.getBoundingClientRect().top - offset + y;
        const oldCount = result.length;
        result = prepend(page.rows, result);
        skipped = Math.max(skipped, page.skipped);
        progress(result.length);
        const distance = reverse ? range() + y : y;
        if (distance <= 2) {
          if (result.length !== oldCount) steady = 0;
          if (++steady >= 3) {
            // A SPA can replace a conversation without changing the URL.
            if (windowOffset(result, start.rows.map(row => row.message)) < 0) {
              throw new Error('扫描期间内容有变化，已保留原预览。请稍后重试。');
            }
            return { rows: result, skipped };
          }
        } else {
          steady = 0;
          // For a fully mounted list, jump directly to the first known row.
          const first = page.rows[0].position - y;
          const stride = Math.max(box.clientHeight * 0.55, -first - box.clientHeight * 0.2);
          move(y - Math.min(distance, stride));
        }
      }
      throw new Error('已到扫描上限，无法确认更早的内容。原预览未变。');
    } finally {
      if (url === location.href && box.isConnected) {
        move(reverse ? top : top + box.scrollHeight - height);
      }
    }
  }

  // Shadow DOM isolates host styles. The working list lives only in this
  // userscript closure, including when navigating between chats in a SPA.
  const host = document.createElement('div');
  host.id = 'aia-web-exporter';
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial !important; color-scheme: light !important }
    * { box-sizing: border-box; font: inherit; color: inherit }
    [hidden] { display: none !important }
    .launch, .panel {
      position: fixed; z-index: 2147483647; right: 18px;
      font: 14px/1.55 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
      text-align: left; color: #1d3040; direction: ltr;
      --muted: #60717d; --line: #e2e8eb; --teal: #087468; --pale: #ebf7f4;
    }
    button, input { margin: 0; padding: 0; background: none; border: 0; min-width: 0 }
    button {
      display: inline-flex; justify-content: center; align-items: center; gap: 6px;
      cursor: pointer; border-radius: 8px; white-space: nowrap; font-weight: 560;
      transition: background .14s ease, color .14s ease;
    }
    button:hover { background: #f0f4f6; color: #13293c }
    button:disabled { pointer-events: none; opacity: .45 }
    input:focus-visible, button:focus-visible { outline: 2px solid #14978a; outline-offset: 2px }
    svg { width: 17px; height: 17px; flex: none }
    .launch {
      bottom: max(24%, 68px); right: 12px; background: #152e37; color: white;
      box-shadow: 0 3px 15px #112c3530; font-size: 13px; font-weight: 600;
      padding: 9px 13px; border-radius: 22px;
    }
    .launch:hover { background: #0a7067; color: white }
    .launch svg { color: #8aecd2 }
    .panel {
      top: 50%; transform: translateY(-50%); width: min(400px, calc(100vw - 32px));
      max-height: calc(100dvh - 32px); background: #fff; border: 1px solid var(--line);
      box-shadow: 0 16px 64px #0e27332b, 0 3px 12px #0e273310;
      padding: 20px; border-radius: 20px; overflow: auto; overscroll-behavior: contain;
    }
    .row { display: flex; align-items: center; gap: 8px; min-width: 0 }
    .grow { flex: 1; min-width: 0 }
    .brand { font-size: 18px; letter-spacing: -.5px; font-weight: 730; line-height: 32px }
    .mark { border-radius: 9px; background: #142e37; color: #90f2d4; width: 32px; height: 32px; display: grid; place-items: center }
    .mark svg { width: 21px; height: 21px }
    .pill { color: var(--teal); background: var(--pale); padding: 3px 9px; border-radius: 12px; font-size: 12px; font-weight: 570 }
    .icon { width: 30px; height: 30px; color: var(--muted); flex: none }
    .icon svg { width: 19px; height: 19px }
    .tabs { border-bottom: 1px solid var(--line); margin: 14px 0; gap: 20px }
    .tabs button { color: var(--muted); padding: 6px 1px 11px; position: relative; border-radius: 0 }
    .tabs button:hover { color: var(--teal); background: transparent }
    .tabs [aria-pressed="true"] { color: var(--teal); font-weight: 660 }
    .tabs [aria-pressed="true"]::after {
      content: ''; position: absolute; bottom: -1px; background: var(--teal);
      height: 2px; border-radius: 2px; left: 0; right: 0;
    }
    .count { height: 18px; min-width: 18px; padding: 0 4px; border-radius: 5px; font-size: 12px; color: var(--muted); background: #eef2f4 }
    .title { gap: 6px; font-size: 16px; font-weight: 650; margin: 2px 0 10px; cursor: text }
    .title svg { color: var(--muted); width: 15px; height: 15px }
    .title input { width: 100%; text-overflow: ellipsis; line-height: 30px }
    .title input:focus { outline: none; box-shadow: inset 0 -1px var(--teal) }
    .tools { justify-content: space-between; color: var(--muted); font-size: 12px; gap: 4px }
    .tools button, .subtle { padding: 5px 4px; font-size: 12px; color: var(--teal) }
    .tools svg { width: 14px; height: 14px }
    label.row { cursor: pointer }
    input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--teal); cursor: pointer; flex: none }
    .list {
      border: 1px solid var(--line); border-radius: 12px; margin-top: 8px;
      overflow: auto; max-height: clamp(136px, 32dvh, 316px); overscroll-behavior: contain;
      scrollbar-width: thin; scrollbar-color: #c7d3d8 transparent;
    }
    .entry { padding: 12px; gap: 10px }
    .entry + .entry { border-top: 1px solid var(--line) }
    .entry:hover { background: #f8fafb }
    .entry .preview {
      text-align: left; font-size: 13px; font-weight: 450; white-space: pre-wrap; overflow-wrap: anywhere;
      line-height: 1.62; display: -webkit-box; -webkit-box-orient: vertical;
      -webkit-line-clamp: 2; overflow: hidden; border-radius: 0;
    }
    .entry .preview:hover { background: transparent; color: var(--teal) }
    .preview[aria-expanded="true"] { display: block }
    .entry input:not(:checked) ~ * { opacity: .52 }
    .avatar { display: grid; place-items: center; align-self: flex-start; width: 23px; height: 23px; border-radius: 7px; background: #eef2f6; font-size: 11px; font-weight: 650; color: #455c72 }
    .avatar.assistant { color: var(--teal); background: #def5ee }
    .entry strong { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
    .entry summary { display: block; cursor: pointer }
    .entry details[open] .small { display: none }
    .queued { margin-top: 8px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px }
    .small, .notice { font-size: 12px; color: var(--muted); line-height: 1.65; overflow-wrap: anywhere }
    .notice { margin: 12px 0; min-height: 20px }
    .notice.warn { color: #93530d }
    .notice.ok { color: var(--teal) }
    .empty { text-align: center; padding: 30px 14px; color: var(--muted); background: #f7f9fa; font-size: 13px; border-radius: 12px }
    .formats { padding: 4px; background: #eef3f5; border-radius: 11px; gap: 4px }
    .formats button { flex: 1; height: 34px; font-size: 13px; color: #546977 }
    .formats [aria-pressed="true"] { box-shadow: 0 1px 4px #1834401a; color: #163340; background: #fff }
    .formats [aria-pressed="true"] svg { color: var(--teal) }
    .actions { margin-top: 12px }
    .actions button { height: 42px; padding: 0 15px; border-radius: 10px }
    .secondary { border: 1px solid #d7e1e5 }
    .primary { color: white; background: var(--teal); font-weight: 620 }
    .primary:hover { background: #005e55; color: white }
    @media (max-width: 500px) {
      .panel { width: auto; left: 8px; right: 8px; padding: 16px; max-height: calc(100dvh - 16px) }
      .launch { right: 8px; padding: 9px 11px }
      .tools { flex-wrap: wrap }
      .actions button { padding: 0 10px }
      .title input { font-size: 16px }
    }
  `);
  root.adoptedStyleSheets = [sheet];
  document.documentElement.append(host);

  const paths = {
    box: 'M3 12v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M3 14h5l2 3h4l2-3h5M12 3v9m-4-4 4 4 4-4',
    close: 'M6 6l12 12M18 6 6 18',
    refresh: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
    scan: 'M4 9V5h4m8 0h4v4M4 15v4h4m8 0h4v-4M3 12h18',
    json: 'M9 4H7a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h2m6-16h2a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-2',
    md: 'M2 17V7l4 5 4-5v10M17 7v10m-4-4 4 4 4-4',
    save: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',
    add: 'M12 5v14M5 12h14',
    edit: 'M4 20l4-1 12-12-3-3L5 16l-1 4ZM14 7l3 3',
    remove: 'M4 6h16m-11 0V3h6v3M6 6l1 14h10l1-14M10 10v6m4-6v6',
  };
  function icon(key) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', paths[key]);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  function element(tag, className, ...children) {
    const el = document.createElement(tag);
    el.className = className;
    el.append(...children);
    return el;
  }
  const row = (cls, ...children) => element('div', 'row ' + cls, ...children);
  function button(label, glyph, action, cls = '') {
    const btn = element('button', cls);
    btn.type = 'button';
    if (glyph) btn.append(icon(glyph));
    if (cls !== 'icon') btn.append(label);
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.addEventListener('click', action);
    return btn;
  }

  const launch = button('导出', 'box', openPanel, 'launch');
  launch.title = 'AIA · 导出对话';
  const panel = element('section', 'panel');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'AIA 对话导出');
  panel.setAttribute('role', 'dialog');
  panel.tabIndex = -1;
  root.append(launch, panel);
  const queue = [];
  let chat, notice, controller, sourceURL, skipped = 0;
  let format = 'json', batch = false, manual = false, customTitle = false;
  let originalTitle;
  let checks = [];
  const checkedIndexes = new Set();

  function notify(text, type = '') {
    notice.className = 'notice ' + type;
    notice.textContent = text;
  }

  function openPanel() {
    launch.hidden = true;
    panel.hidden = false;
    batch = false;
    reload();
    panel.focus({ preventScroll: true });
  }

  function closePanel() {
    controller?.abort();
    controller = null;
    chat = null;
    panel.hidden = true;
    panel.replaceChildren();
    checks = [];
    launch.hidden = false;
    launch.focus({ preventScroll: true });
  }

  function applyPage(page, scope) {
    chat = toChat(page.rows, scope);
    originalTitle = chat.title;
    customTitle = false;
    sourceURL = location.href;
    manual = false;
    skipped = page.skipped;
    selectAll();
    draw();
  }

  function reload() {
    try {
      applyPage(readPage(), 'page');
    } catch {
      applyPage({ rows: [], skipped: 0 }, 'page');
      notify('页面结构无法识别，请用手动摘录。', 'warn');
    }
  }

  function selectAll() {
    checkedIndexes.clear();
    chat.messages.forEach((_, i) => checkedIndexes.add(i));
  }

  function selected() {
    if (batch) return queue;
    const messages = chat.messages.filter((_, i) => checkedIndexes.has(i));
    if (!messages.length) return [];
    const scope = checkedIndexes.size === chat.messages.length ? chat.scope : 'selection';
    return [{ ...chat, title: chat.title.trim() || titleExcerpt(messages), scope, messages }];
  }

  function enqueue(item) {
    if (queue.some(c => c.id === item.id && JSON.stringify(c) === JSON.stringify(item))) return false;
    queue.push(item);
    return true;
  }

  function addToQueue() {
    const [item] = selected();
    if (!item) return;
    if (!enqueue(item)) {
      notify('这份对话已经在清单中。');
      return;
    }
    draw();
    notify('已加入清单。在当前标签页打开另一段对话后可继续添加。', 'ok');
  }

  async function scanPage() {
    if (sourceURL !== location.href) {
      notify('页面已切换，请先重新读取。', 'warn');
      return;
    }
    const task = new AbortController();
    controller = task;
    draw();
    try {
      const result = await scan(task.signal, count => notify(`正在向上扫描，已读取 ${count} 条消息…`));
      if (task !== controller) return;
      const index = windowOffset(result.rows, chat.messages);
      const subset = checkedIndexes.size < chat.messages.length;
      if (index < 0 || (subset && windowOffset(result.rows, chat.messages, index + 1) >= 0)) {
        throw new Error('无法匹配之前选择的消息，原预览未变。请重新读取再扫描。');
      }
      const previous = chat;
      const previousSelection = new Set(checkedIndexes);
      chat = toChat(result.rows, 'scroll', previous.id);
      originalTitle = chat.title;
      if (customTitle) chat.title = previous.title;
      skipped = result.skipped;
      selectAll();
      if (subset) {
        for (let i = 0; i < previous.messages.length; i++) {
          if (!previousSelection.has(i)) checkedIndexes.delete(index + i);
        }
      }
      controller = null;
      draw();
      notify(`扫描到 ${chat.messages.length} 条消息。请核对首尾，网站可能未加载全部历史。`);
    } catch (error) {
      if (task !== controller) return;
      controller = null;
      draw();
      notify(error.message || '扫描失败，请重新读取。', 'warn');
    }
  }

  function beginManual() {
    manual = true;
    customTitle = false;
    sourceURL = location.href;
    chat = { ...toChat([], 'selection'), id: routeID(new URL(sourceURL)) || 'local:' + crypto.randomUUID() };
    chat.title = originalTitle = '';
    selectAll();
    draw();
  }

  function appendSelection(role) {
    if (sourceURL !== location.href) {
      notify('页面已切换，请先保存摘录，再重新读取。', 'warn');
      return;
    }
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (!text || !document.body.contains(selection.anchorNode) || !document.body.contains(selection.focusNode)) {
      notify('先在对话中选中一段文字，然后点击「提问」或「回答」。', 'warn');
      return;
    }
    checkedIndexes.add(chat.messages.length);
    chat.messages.push({ role, text });
    originalTitle = titleExcerpt(chat.messages);
    selection.removeAllRanges();
    draw();
  }

  function messageList(list, changed) {
    checks = chat.messages.map((msg, i) => {
      const check = element('input', '');
      check.type = 'checkbox';
      check.setAttribute('aria-label', `选择第 ${i + 1} 条消息`);
      check.checked = checkedIndexes.has(i);
      check.addEventListener('change', () => {
        if (check.checked) checkedIndexes.add(i);
        else checkedIndexes.delete(i);
        changed();
      });
      const avatar = element('span', 'avatar ' + msg.role, msg.role === 'user' ? '我' : 'AI');
      const text = element('button', 'preview grow', msg.text);
      text.type = 'button';
      text.title = '展开或收起消息';
      text.setAttribute('aria-expanded', 'false');
      text.addEventListener('click', () => {
        text.setAttribute('aria-expanded', String(text.getAttribute('aria-expanded') !== 'true'));
      });
      list.append(row('entry', check, avatar, text));
      return check;
    });
  }

  function queueList(list) {
    for (const [i, item] of queue.entries()) {
      const remove = button(`移除第 ${i + 1} 段对话`, 'remove', () => {
        queue.splice(i, 1);
        draw();
      }, 'icon');
      const summary = element('summary', '', element('strong', '', item.title),
        element('span', 'small', `${item.messages.length} 条消息 · 展开查看`));
      const details = element('details', 'grow', summary);
      details.addEventListener('toggle', () => {
        if (details.open) {
          const text = item.messages.map(m => (m.role === 'user' ? '我' : site.name) + '　' + m.text);
          details.append(element('div', 'queued', text.join('\n\n')));
        } else details.replaceChildren(summary);
      });
      list.append(row('entry', details, remove));
    }
  }

  function showHistory() {
    const links = historyLinks();
    const back = button('返回清单', null, () => { batch = true; draw(); }, 'secondary');
    const title = row('brand', element('span', 'grow', '选择侧栏历史'), button('关闭', 'close', closePanel, 'icon'));
    notice = element('div', 'notice');
    notice.setAttribute('role', 'status');
    panel.replaceChildren(title, notice);
    if (!links.length) {
      notify('此页没有可读取的同站会话链接。');
      panel.append(element('div', 'empty', '可展开历史侧栏后重试。若网站不提供会话链接，请打开各段对话后逐个加入清单。'),
        row('actions', back, button('重新查找', 'refresh', showHistory, 'primary grow')));
      return;
    }

    notify('按顺序在一个新标签页打开所选链接。仅采集加载出的问答，请在下载前核对清单。');
    const list = element('div', 'list');
    const toggle = element('input', '');
    toggle.type = 'checkbox';
    const count = element('span', '');
    const cancel = button('停止读取', 'close', () => controller?.abort(), 'secondary');
    const start = button('读取并加入清单', 'add', startBatch, 'primary grow');
    cancel.hidden = true;
    const entries = links.map(link => {
      const choice = element('input', '');
      choice.type = 'checkbox';
      choice.setAttribute('aria-label', '选择 ' + link.title);
      choice.addEventListener('change', refresh);
      const status = element('span', 'small', '…' + link.id.slice(-8));
      const detail = element('div', 'grow', element('strong', '', link.title), status);
      list.append(element('label', 'row entry', choice, detail));
      return { link, choice, status };
    });
    function refresh() {
      const available = entries.filter(e => !e.choice.disabled);
      const n = available.filter(e => e.choice.checked).length;
      toggle.indeterminate = n > 0 && n !== available.length;
      toggle.checked = n > 0 && n === available.length;
      toggle.disabled = !available.length;
      count.textContent = `选择全部 · 已选 ${n} / ${available.length}`;
      start.disabled = !n;
    }
    toggle.addEventListener('change', () => {
      for (const { choice } of entries) if (!choice.disabled) choice.checked = toggle.checked;
      refresh();
    });
    panel.append(row('tools', element('label', 'row', toggle, count)), list,
      row('actions', back, cancel, start));
    refresh();

    async function startBatch() {
      const targets = entries.filter(e => !e.choice.disabled && e.choice.checked);
      if (!targets.length || controller) return;
      const tab = window.open('about:blank', '_blank');
      if (!tab) {
        notify('浏览器阻止了新标签页。请允许此站点打开弹窗后重试，或手动加入清单。', 'warn');
        return;
      }
      tab.opener = null;
      const job = new AbortController();
      controller = job;
      back.disabled = toggle.disabled = true;
      for (const { choice } of entries) choice.disabled = true;
      cancel.hidden = false;
      start.hidden = true;
      let path = null, complete = 0, stopped = '';
      try {
        for (const [i, entry] of targets.entries()) {
          if (job.signal.aborted) throw new Error('已停止读取');
          if (tab.closed || (path && tab.location.pathname !== path)) throw new Error('读取标签页已关闭或切换');
          const { link, status } = entry;
          notify(`正在读取 ${i + 1} / ${targets.length}。可随时停止，保留已加入的内容。`);
          status.textContent = '正在等待问答加载…';
          const previous = tab.document;
          path = link.path;
          tab.location.replace(location.origin + path);
          const item = await readHistoryTab(tab, link, previous, job.signal);
          if (item) {
            status.textContent = (enqueue(item) ? '已加入' : '清单已有') + ` · ${item.messages.length} 条消息`;
            entry.choice.checked = false;
            entry.done = true;
            complete++;
          } else {
            status.textContent = '未能确认问答，请手动打开核对';
          }
        }
      } catch (error) {
        stopped = error.name === 'SecurityError' ? '网站限制读取或登录已失效' : error.message;
      } finally {
        try {
          if (!tab.closed && (tab.location.href === 'about:blank' ||
              (tab.location.origin === location.origin && tab.location.pathname === path))) tab.close();
        } catch { /* Leave a redirected tab under the user's control. */ }
      }
      if (controller !== job) return;
      controller = null;
      for (const entry of entries) {
        entry.choice.disabled = !!entry.done;
        if (entry.status.textContent === '正在等待问答加载…') entry.status.textContent = '读取已中止';
      }
      back.disabled = false;
      cancel.hidden = true;
      start.hidden = false;
      refresh();
      const summary = `成功读取 ${complete} / ${targets.length}，清单共 ${queue.length} 段。`;
      notify((stopped ? stopped + '。' : '') + summary, complete < targets.length ? 'warn' : 'ok');
    }
  }

  function draw() {
    const busy = !!controller;
    const current = button('当前对话', null, () => {
      batch = false;
      if (!manual && sourceURL !== location.href) reload();
      else draw();
    });
    const saved = button('导出清单', null, () => { batch = true; draw(); });
    const history = button('侧栏历史', null, showHistory);
    history.disabled = current.disabled = busy;
    saved.append(element('span', 'count', String(queue.length)));
    saved.disabled = busy;
    current.setAttribute('aria-pressed', String(!batch));
    saved.setAttribute('aria-pressed', String(batch));
    const headline = row('brand', element('span', 'mark', icon('box')),
      element('span', 'grow', 'AIA 对话导出'), element('span', 'pill', site.name),
      button('关闭', 'close', closePanel, 'icon'));
    panel.replaceChildren(headline, row('tabs', current, saved, history));
    const list = element('div', 'list');
    notice = element('div', 'notice');
    notice.setAttribute('role', 'status');

    const save = button(batch ? `下载 ${queue.length} 段对话` : '下载对话', 'save', () => {
      const items = selected();
      if (!items.length) return;
      try {
        download(items, format);
        notify('已发起下载，请在浏览器的下载记录中确认。', 'ok');
      } catch {
        notify('无法开始下载，请检查浏览器的下载设置。', 'warn');
      }
    }, 'primary grow');
    const add = button('加入清单', 'add', addToQueue, 'secondary');
    const title = element('input', 'grow');
    title.disabled = busy;
    title.setAttribute('aria-label', '对话标题');
    title.placeholder = '对话标题';
    title.value = chat.title;
    title.addEventListener('input', () => {
      chat.title = title.value;
      customTitle = true;
    });

    const total = chat.messages.length;
    const check = element('input', '');
    check.type = 'checkbox';
    check.disabled = busy;
    check.setAttribute('aria-label', '全选消息');
    const count = element('span', '');
    function changed() {
      // An automatically derived title must not reveal a deselected prompt.
      if (!customTitle) {
        chat.title = checkedIndexes.size === total ? originalTitle
          : titleExcerpt(chat.messages.filter((_, i) => checkedIndexes.has(i)));
        title.value = chat.title;
      }
      save.disabled = busy || (batch ? !queue.length : !checkedIndexes.size);
      add.disabled = busy || !checkedIndexes.size;
      check.checked = total > 0 && checkedIndexes.size === total;
      check.indeterminate = checkedIndexes.size > 0 && checkedIndexes.size < total;
      count.textContent = `已选 ${checkedIndexes.size} / ${total}`;
    }
    check.addEventListener('change', () => {
      if (check.checked) selectAll();
      else checkedIndexes.clear();
      for (const cb of checks) cb.checked = check.checked;
      changed();
    });

    if (batch) {
      if (queue.length) {
        queueList(list);
        panel.append(list);
      } else {
        panel.append(element('div', 'empty', '在「当前对话」中点击「加入清单」，即可合并下载多段对话。'));
      }
      notify('清单仅保留在此标签页。刷新、关闭或跨页面跳转前请下载。');
    } else {
      if (total) panel.append(element('label', 'row title', title, icon('edit')));
      const tools = row('tools');
      if (total) tools.append(element('label', 'row grow', check, count));
      if (busy) {
        tools.append(button('取消扫描', 'close', () => controller?.abort()));
        notify('正在扫描，请勿切换对话…');
      } else {
        tools.append(button('重新读取', 'refresh', reload));
        if (manual) {
          for (const [role, label] of [['user', '提问'], ['assistant', '回答']]) {
            const action = button(label, 'add', () => appendSelection(role));
            action.addEventListener('mousedown', event => event.preventDefault());
            tools.append(action);
          }
          notify('在网页上选中文字，再点击「提问」或「回答」。重新读取会退出摘录。');
        } else {
          if (total) tools.append(button('扫描长对话', 'scan', scanPage));
          tools.append(button('手动摘录', null, beginManual));
          const userCount = chat.messages.filter(m => m.role === 'user').length;
          const summary = `${userCount} 条提问 · ${total - userCount} 条回答`;
          if (!total) notify('只读取已显示的消息，不访问账号或下载附件。');
          else if (skipped) notify(`${summary}，已跳过 ${skipped} 个空白或非文本块。`, 'warn');
          else if (chat.id.startsWith('local:')) notify(`${summary}。无会话编号，页面重载后将另存。`, 'warn');
          else if (!userCount || !chat.messages.some(m => m.role === 'assistant')) {
            notify(`${summary}。只识别到一方，请检查是否有遗漏。`, 'warn');
          } else notify(`${summary}。仅含已加载的内容，不下载附件。`);
        }
      }
      panel.append(tools);
      if (total) {
        messageList(list, changed);
        for (const cb of checks) cb.disabled = busy;
        panel.append(list);
        if (manual) list.scrollTop = list.scrollHeight;
      } else {
        panel.append(element('div', 'empty', manual ? '等待添加第一条摘录' :
          '未识别到对话。请打开一段对话并等待加载，或使用手动摘录。'));
      }
    }

    const formats = row('formats');
    for (const [key, label] of [['json', 'AIA JSON'], ['md', 'Markdown']]) {
      const option = button(label, key, () => {
        format = key;
        for (const item of formats.children) item.setAttribute('aria-pressed', String(item === option));
      });
      option.setAttribute('aria-pressed', String(format === key));
      formats.append(option);
    }
    panel.append(notice, formats, batch ? row('actions', save) : row('actions', add, save));
    changed();
  }

  panel.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') closePanel();
  });
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('AIA · 导出对话', () => {
      if (panel.hidden) openPanel();
      else panel.focus({ preventScroll: true });
    });
  }
})();
