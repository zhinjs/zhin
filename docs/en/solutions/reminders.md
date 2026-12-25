---
title: Create reminders without AI
description: Fill missing reminder fields through chat and confirm the exact date, timezone and content before saving
---

# Create reminders without AI

With the persistent reminder plugin loaded, say `remind me in 10 minutes to stretch` in a chat. The bot answers with the time and how to undo it, and @-mentions you in a group when it is due. Or send `remind create` to be asked for the time and content and to confirm before saving. No model or Agent is required.

## Check the instance and timezone

Follow the [reminder plugin README](https://github.com/zhinjs/zhin/tree/main/plugins/utils/reminder) to install and load it with a persistent Database Host and the required Schedule Feature. Missing storage is a startup error, not an in-memory fallback.

On the Reminders page of the Console, choose Set timezone: this device's timezone is already filled in. If none is set yet, the first reminder made on that page saves it too. You can also set it in the plugin configuration, which then wins:

```yaml
timezone: Asia/Shanghai
```

With neither, times are read as **UTC**, and the page and the chat say so. Local calendar expressions in the `create` command use this timezone, never an inferred sender or server timezone. Existing `at`, Console and Agent absolute timestamps still require an offset.

## Create and confirm

Whole sentences: `remind me in 10 minutes to stretch`, `提醒我十分钟后喝水`, `明天九点提醒我开会`. They already carry the time and the text, so they are saved at once. A clock time such as `明天九点` is confirmed first while no timezone is set, and so is an hour that may be morning or afternoon, such as `明天3点`. If the account has a command prefix, put it in front of the sentence.

These examples assume a `/` account prefix and no plugin namespace; adjust both for your actual account and instance:

```text
/remind create 十分钟后 喝水
/remind create 明天九点 开会前检查资料
/remind create "明天下午三点半" 提交周报
/remind create 2027-01-01T09:00:00+08:00 新年会议
```

Send only `/remind create` to be asked for time and content. Quote an expression containing spaces in a command argument; a follow-up answer may contain the entire expression directly.

Review the absolute date, timezone and content, then reply `确认` or `confirm`. No task exists before confirmation, and waiting does not move the displayed time. Follow-up answers need no command prefix. Reply a cancel word such as `取消`, `退出` or `cancel` (Chinese or English alike) to exit before starting another command; a command sent during a pending question may be interpreted as its answer.

Use `/remind list` to inspect and `/remind cancel <number>` to cancel your own reminder. Creation confirms persistent storage, not eventual platform delivery.

If no creation result arrives after confirmation, check `/remind list` in the original conversation first. A missing result does not prove that saving failed; do not create it again blindly.

## Supported time expressions

| Expression | Meaning |
| --- | --- |
| `十分钟后`, `半小时后`, `2小时后`, `一天后` | Fixed intervals; a day means 24 hours |
| `今天18:30`, `明天九点`, `后天九点半` | A local date and clock; nine without a period marker means 09:00 |
| `明天下午三点半`, `明天晚上九点` | Afternoon or evening in the configured timezone |
| `2027-01-01T09:00:00+08:00` | An absolute ISO timestamp with an explicit offset |

A bare `九点` does not guess a date, and an elapsed `今天九点` is not moved to tomorrow. Calendar recurrences such as `每天九点` or `每周一` are outside this flow. Existing `/remind every 3600 喝水` means a fixed interval, not the same local hour across daylight-saving changes.

Nonexistent or repeated local clocks during a timezone transition require an ISO timestamp with an offset. Timeout creates no task; invalid answers do not extend the overall deadline. Plugin retirement or a generation change ends an old question.

## Delivery and ownership

Chat creates a personal reminder for the exact original account, conversation kind and ID, parent and thread. Another sender, account or similarly named topic cannot list or cancel it.

Questions and confirmation accept plain text, so buttons, Markdown and images are optional. Delivery uses the shared message pipeline. An uncertain delivery is not automatically retried; inspect the original conversation and task first.

The [Administrator tasks](../paths/console.md#administrator-task-center) tab of Console Operations → Scheduled tasks manages a separate task category with explicitly selected targets. Its time field still requires ISO timestamps with an offset; this chat flow does not add natural-time parsing to administrator tasks.
