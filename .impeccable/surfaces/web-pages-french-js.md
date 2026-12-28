---
version: 1
slug: "web-pages-french-js"
primary_target: "web/pages/french.js"
related_targets: []
---

# Surface brief: #/french (法语每日练习)

Mode: operate. Redrawn 2026-12-27 from the approved sample page (全站统一); replaces the 2026-12-01 "一周小路".

THESIS: open the page and start speaking. One big card starts 5 秒接话; everything else is one tap away or a number to glance at.
OWN-WORLD: the shared kit (`.k-app`, `.k-card`, `.k-btn`, `.k-seg`) with French blue from `body[data-m=fr]`. Page-only parts live in `web/french.css` under `.pg-french`.
STORY: 接话 | 对聊 | 今日一说 | 语岛 | 开口卡片. Each opens a full-width stage inside the page (no modal), Esc or 退出 returns to the button it came from.
FIRST VIEWPORT: desktop shows every card at once; phone splits into 接话 / 对聊 / 进展 tabs, and the due deck shrinks to a bar when the hero needs the room. One screen; the body scrolls only while a fault line is showing on a short window.
RULES: a failed save says what failed, keeps what was typed or said, and offers 再试一次. AI silence never becomes a made-up comment or score. 换一张 only moves a card to the back of the round; 不要这句了 asks the server and can be undone for 5 seconds. A null week is hatched, not 0.
MODULES: `web/pages/french.js` (page and stages), `web/french-api.js` (requests, French punctuation), `web/french-voice.js` (shared speech engine, also used by lesson and chat).
TESTS: `tests/french_*.test.mjs` on `french_rig.mjs` + `french_fake.mjs`; AI, speech and microphone are always fake.
