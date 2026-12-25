---
"@zhin.js/plugin-reminder": patch
"@zhin.js/core": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-lark": patch
---

feat(reminder): `提醒我十分钟后喝水` / `明天九点提醒我开会` / `remind me in 10 minutes to stretch` create a reminder in one sentence; a due reminder @-mentions its creator in groups and channels; the confirmation and the answer show time and text only, with the command that undoes it; `半小时后` and `两个小时后` are understood

feat(reminder): the Reminders page has 「设置时区」 filled in with the browser's timezone, and the first reminder made there saves it. `timezone` in the configuration no longer defaults to a written `UTC`; without either, times are still read as UTC and the page and chat say so

fix(core): yes/no questions accept 「好的」「行」「可以」 and 「不用」「不用了」; approvals still take only explicit words

fix(telegram,kook): an @ of a person by id reaches them: Telegram links the user (a bare number notified nobody), KOOK no longer drops `mention` segments

fix(lark): a display name in an @ can no longer add another `<at>` tag
