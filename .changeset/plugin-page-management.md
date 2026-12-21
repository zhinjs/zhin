---
"@zhin.js/client": minor
"@zhin.js/console-contract": minor
"@zhin.js/pagemanager": patch
---

Declarative plugin pages can manage their records, not only list, create and delete them. A row action with `fields` opens an edit dialog prefilled from the row and sends `{ id, ...values }`; `hidden` leaves a row action out for some rows (pause / resume). A section takes `emptyDescription`, `emptyAction` (a page action offered in the empty state) and `totalKey` (says when the list is cut short). The `{ $cron: path }` value expression reads a cron expression in plain words (「每 5 分钟」), and `describeCron` is exported. With more than two header actions, only primary ones stay buttons and the rest go to a 「更多」 menu; `overflow` overrides.
