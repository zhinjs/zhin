/**
 * QQ 系统表情（小黄脸）里常用作消息回应的那一组：值是 QQ 表情 id，label 是表情名。
 * icqq、NapCat、Milky 的群消息回应和官方 QQ 机器人的频道表态都用这套 id，Console 把它们画成 QQ 表情。
 */
export const QQ_FACE_REACTIONS: readonly Readonly<{ value: string; label: string }>[] = Object.freeze([
  { value: '76', label: '赞' }, { value: '66', label: '爱心' }, { value: '124', label: 'OK' },
  { value: '99', label: '鼓掌' }, { value: '144', label: '喝彩' }, { value: '320', label: '庆祝' },
  { value: '319', label: '比心' }, { value: '299', label: '牛啊' }, { value: '297', label: '拜谢' },
  { value: '182', label: '笑哭' }, { value: '179', label: 'doge' }, { value: '264', label: '捂脸' },
  { value: '271', label: '吃瓜' }, { value: '269', label: '暗中观察' }, { value: '268', label: '问号脸' },
  { value: '270', label: 'emm' }, { value: '106', label: '委屈' }, { value: '285', label: '摸鱼' },
  { value: '104', label: '哈欠' }, { value: '267', label: '头秃' }, { value: '326', label: '生气' },
].map((item) => Object.freeze(item)));

/** {@link QQ_FACE_REACTIONS} 的 id 列表（能力画像 `emojis`）。 */
export const QQ_FACE_REACTION_IDS: readonly string[] = Object.freeze(QQ_FACE_REACTIONS.map((item) => item.value));
