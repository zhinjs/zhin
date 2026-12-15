import { describe, it, expect } from "vitest";
import { genDmMessageId, genGroupMessageId } from "@icqqjs/icqq";
import { promoteInboundMessagePayload } from "zhin.js/adapter";
import {
  InboundMessageDeduper,
  extractQuoteMetaFromIcqqSource,
  icqqElementsToSegments,
  isIcqqBotMentioned,
  isIcqqGroupTempPrivateMessage,
  isIcqqMessagePostType,
  normalizeIcqqInboundMessage,
  resolveChannelFromIcqqMessage,
  resolveIcqqInboundMessageId,
  resolveInboundContent,
  resolveIcqqQuoteIdFromEvent,
  findIcqqNestedMessageSource,
  resolveQuoteIdFromIcqqSource,
  resolveIcqqInboundMedia,
  messageLookupFromIcqqSource,
  shouldSkipSelfInboundMessage,
  unwrapIcqqEventPayload,
} from "../src/icqq-inbound.js";
import { icqqInboundConversation } from "../src/protocol.js";

const ntPrivatePayload = {
  post_type: "message",
  message_id: "YunIUgAArBE+Jdi2ahlnsgA=",
  nt: true,
  user_id: 1659488338,
  time: 1780049842,
  seq: 44049,
  message: [{ type: "text", text: "te" }],
  raw_message: "te",
  message_type: "private",
  sub_type: "friend",
  sender: { user_id: 1659488338, nickname: "归雨" },
  from_id: 1659488338,
  to_id: 8596238,
  self_id: 8596238,
} as const;

describe("isIcqqMessagePostType", () => {
  it("接受 post_type=message", () => {
    expect(isIcqqMessagePostType(ntPrivatePayload)).toBe(true);
  });

  it("忽略非 message 事件", () => {
    expect(isIcqqMessagePostType({ post_type: "notice", time: 1 })).toBe(
      false,
    );
  });

  it("兼容旧版无 post_type 的私聊", () => {
    expect(
      isIcqqMessagePostType({
        type: "private",
        from_id: 1,
        user_id: 2,
        nickname: "u",
        raw_message: "hi",
        time: 100,
      }),
    ).toBe(true);
  });
});

describe("IcqqMessageEvent.source", () => {
  it("resolveQuoteIdFromIcqqSource 读取 message_id", () => {
    expect(
      resolveQuoteIdFromIcqqSource({
        message_id: "YunIUgAArBE+Jdi2ahlnsgA=",
        time: 100,
        seq: 1,
      }),
    ).toBe("YunIUgAArBE+Jdi2ahlnsgA=");
  });

  it("resolveIcqqQuoteIdFromEvent 优先 source", () => {
    expect(
      resolveIcqqQuoteIdFromEvent({
        post_type: "message",
        user_id: 1,
        time: 100,
        message_type: "group",
        source: { message_id: "quoted-id-1" },
      } as any),
    ).toBe("quoted-id-1");
  });

  it("findIcqqNestedMessageSource 从嵌套 data 找到 source", () => {
    const nested = {
      post_type: "message",
      message_type: "group",
      group_id: 1,
      user_id: 2,
      time: 1,
      data: {
        detail: {
          source: {
            message_id: "nested-quote-id",
            raw_message: "被引用的图",
            message: [{ type: "image", url: "https://example.com/a.jpg" }],
          },
        },
      },
    };
    expect(findIcqqNestedMessageSource(nested)?.message_id).toBe(
      "nested-quote-id",
    );
    expect(resolveIcqqQuoteIdFromEvent(nested as any)).toBe("nested-quote-id");
  });

  it("NT source 仅有 seq/rand + 字符串 message 时仍可解析引用", () => {
    const source = {
      user_id: 8596238,
      time: 1780306134,
      seq: 6127,
      rand: 1260414771,
      message: "抱歉，我无法查看您发送的图片。",
    };
    expect(resolveQuoteIdFromIcqqSource(source)).toBe("6127:1260414771");
    const p = messageLookupFromIcqqSource(source);
    expect(p?.messageId).toBe("6127:1260414771");
    expect(p?.content).toEqual([
      { type: "text", data: { text: "抱歉，我无法查看您发送的图片。" } },
    ]);
    const expectedGroupId = genGroupMessageId(201193925, 8596238, 6127, 1260414771, 1780306134);
    expect(
      resolveIcqqQuoteIdFromEvent({
        post_type: "message",
        user_id: 1659488338,
        time: 1780306622,
        message_type: "group",
        group_id: 201193925,
        source,
      } as any),
    ).toBe(expectedGroupId);
  });

  it("QQNT 群 source 含 64 位 msg_id 时生成标准 28 字符 base64 message_id（而非 64 位 msg_id）", () => {
    const source = {
      seq: 6127,
      rand: 1260414771,
      time: 1780306134,
      user_id: 8596238,
      msg_id: 72057595200663298n,
      message: "原群消息",
    };
    const expected = genGroupMessageId(201193925, 8596238, 6127, 1260414771, 1780306134);
    expect(expected).toHaveLength(28);
    expect(resolveQuoteIdFromIcqqSource({ ...source, group_id: 201193925 })).toBe(expected);
    expect(resolveQuoteIdFromIcqqSource(source, { groupId: 201193925, messageType: "group" })).toBe(expected);
    expect(
      resolveIcqqQuoteIdFromEvent({
        post_type: "message",
        user_id: 1659488338,
        time: 1780306622,
        message_type: "group",
        group_id: 201193925,
        source,
      } as any),
    ).toBe(expected);
    const content = resolveInboundContent({
      post_type: "message",
      user_id: 1659488338,
      time: 1780306622,
      message_type: "group",
      group_id: 201193925,
      message: [{ type: "text", text: "回复内容" }],
      raw_message: "回复内容",
      source,
    } as any);
    expect(content[0]).toEqual({
      type: "reply",
      data: { message_id: expected, senderName: "8596238", summary: "原群消息" },
    });
  });

  it("QQNT 私聊 source 含 64 位 msg_id 时生成标准 base64 DM message_id", () => {
    const source = {
      seq: 44049,
      rand: 1260414771,
      time: 1780049842,
      user_id: 1659488338,
      msg_id: 72057595200663298n,
      message: "原私聊消息",
    };
    const expected = genDmMessageId(1659488338, 44049, 1260414771, 1780049842);
    expect(
      resolveIcqqQuoteIdFromEvent({
        post_type: "message",
        user_id: 1659488338,
        time: 1780049900,
        message_type: "private",
        source,
      } as any),
    ).toBe(expected);
  });

  it("缺少 rand/time 时降级为 seq（不回退到 64 位 msg_id）", () => {
    expect(
      resolveQuoteIdFromIcqqSource(
        { seq: 6127, user_id: 8596238, msg_id: 72057595200663298n },
        { groupId: 201193925, messageType: "group" },
      ),
    ).toBe("6127");
    expect(
      resolveQuoteIdFromIcqqSource(
        { seq: 6127, rand: 99, msg_id: 72057595200663298n },
        { groupId: 201193925, messageType: "group" },
      ),
    ).toBe("6127:99");
  });

  it("仅在 message_id 与 seq 均缺失时才回退到 msg_id", () => {
    expect(
      resolveQuoteIdFromIcqqSource({ msg_id: 72057595200663298n }),
    ).toBe("72057595200663298");
    expect(
      resolveQuoteIdFromIcqqSource({ msg_id: "72057595200663298" }),
    ).toBe("72057595200663298");
  });

  it("messageLookupFromIcqqSource 解析正文", () => {
    const p = messageLookupFromIcqqSource({
      message_id: "q1",
      raw_message: "被引用的文字",
      sender: { user_id: 2, nickname: "Alice" },
    });
    expect(p?.messageId).toBe("q1");
    expect(p?.content).toEqual([
      { type: "text", data: { text: "被引用的文字" } },
    ]);
  });

  it("resolveInboundContent 从 source 补 reply 段", () => {
    const content = resolveInboundContent({
      post_type: "message",
      user_id: 1,
      time: 100,
      message_type: "group",
      group_id: 1,
      message: [{ type: "text", text: "这是什么" }],
      raw_message: "这是什么",
      source: { message_id: "src-msg-id", raw_message: "原消息" },
    } as any);
    expect(content[0].type).toBe("reply");
    expect(content[0].data).toMatchObject({ message_id: "src-msg-id" });
  });
});

describe("resolveInboundContent", () => {
  it("message 段无 reply 时从 raw_message 的 [reply:id] 合并", () => {
    const content = resolveInboundContent({
      post_type: "message",
      user_id: 1,
      time: 100,
      message_type: "group",
      group_id: 860669870,
      message: [
        { type: "at", qq: "907624307" },
        { type: "at", qq: "8596238" },
        { type: "text", text: "这是什么" },
      ],
      raw_message: "[reply:M0zHrrS7mJ0AC8rBcOxj/moZcDUB]@907624307 @8596238 这是什么",
    } as any);
    expect(content[0]).toEqual({
      type: "reply",
      data: {
        message_id: "M0zHrrS7mJ0AC8rBcOxj/moZcDUB",
      },
    });
    expect(content[1]).toEqual({ type: "mention", data: { target: "907624307" } });
    expect(content[2]).toEqual({ type: "mention", data: { target: "8596238" } });
  });
});

describe("normalizeIcqqInboundMessage", () => {
  it("解析 NT 私聊 payload", () => {
    const n = normalizeIcqqInboundMessage(ntPrivatePayload as any);
    expect(n).toMatchObject({
      messageId: "YunIUgAArBE+Jdi2ahlnsgA=",
      idSource: "message_id",
      channelType: "private",
      channelId: "1659488338",
      userId: "1659488338",
      nickname: "归雨",
    });
    expect(n?.senderRole).toBeUndefined();
    expect(n?.content).toEqual([{ type: "text", data: { text: "te" } }]);
  });

  it("群聊 payload 保留 sender.role", () => {
    const n = normalizeIcqqInboundMessage({
      post_type: "message",
      message_id: "C/35xWLpyFIAABgcUEQr0Wof1QkB",
      user_id: 1659488338,
      time: 1780471049,
      message: [{ type: "text", text: "test" }],
      raw_message: "test",
      message_type: "group",
      sender: { user_id: 1659488338, nickname: "归雨", role: "owner" },
      group_id: 201193925,
      self_id: 8596238,
    } as any);
    expect(n?.channelType).toBe("group");
    expect(n?.senderRole).toBe("owner");
  });
});

describe("群名", () => {
  const base = {
    post_type: "message",
    message_id: "m-gn",
    user_id: 1,
    time: 1780471049,
    message: [{ type: "text", text: "x" }],
    raw_message: "x",
    message_type: "group",
    sender: { user_id: 1, nickname: "a" },
    group_id: 201193925,
  };
  it("群消息携带 group_name 时进入 groupName 与 conversation.name", () => {
    const n = normalizeIcqqInboundMessage({ ...base, group_name: " 测试群 " } as any);
    expect(n?.groupName).toBe("测试群");
    const conv = icqqInboundConversation("ep", { channelType: "group", channelId: "201193925", name: n?.groupName });
    expect(conv).toMatchObject({ kind: "group", id: "201193925", name: "测试群" });
  });
  it("无 group_name 或私聊时不设置名称", () => {
    expect(normalizeIcqqInboundMessage(base as any)?.groupName).toBeUndefined();
    expect(icqqInboundConversation("ep", { channelType: "private", channelId: "1", name: "x" })).not.toHaveProperty("name");
  });
});

describe("resolveIcqqInboundMessageId", () => {
  it("优先 message_id，其次 msg_id", () => {
    expect(
      resolveIcqqInboundMessageId(ntPrivatePayload as any, "1"),
    ).toEqual({ id: "YunIUgAArBE+Jdi2ahlnsgA=", source: "message_id" });

    const withMsgId = {
      ...ntPrivatePayload,
      message_id: undefined,
      msg_id: "72057595080595638",
    };
    expect(resolveIcqqInboundMessageId(withMsgId as any, "1")).toEqual({
      id: "72057595080595638",
      source: "msg_id",
    });
  });
});

describe("InboundMessageDeduper", () => {
  it("同一 message_id 只处理一次", () => {
    const d = new InboundMessageDeduper();
    expect(d.shouldProcess("abc")).toBe(true);
    expect(d.shouldProcess("abc")).toBe(false);
    expect(d.shouldProcess("other")).toBe(true);
  });
});

describe("shouldSkipSelfInboundMessage", () => {
  it("跳过 bot 自己发出的消息", () => {
    expect(
      shouldSkipSelfInboundMessage({
        ...ntPrivatePayload,
        user_id: 8596238,
      } as any),
    ).toBe(true);
  });
});

describe("unwrapIcqqEventPayload", () => {
  it("从 event.data 解包", () => {
    expect(
      unwrapIcqqEventPayload({
        id: "sub",
        event: "message",
        data: ntPrivatePayload,
      }),
    ).toEqual(ntPrivatePayload);
  });

  it("从根级 OneBot 字段解包", () => {
    const flat = { id: "sub", event: "push", ...ntPrivatePayload };
    expect(unwrapIcqqEventPayload(flat as any)).toMatchObject({
      post_type: "message",
      user_id: 1659488338,
    });
  });

  it("仅 from_id 无 user_id 仍视为消息", () => {
    const payload = {
      post_type: "message",
      message_type: "private",
      from_id: 1659488338,
      time: 1780049842,
      message: [{ type: "text", text: "hi" }],
    };
    expect(isIcqqMessagePostType(payload)).toBe(true);
    expect(normalizeIcqqInboundMessage(payload as any)?.userId).toBe(
      "1659488338",
    );
  });
});

describe("icqqElementsToSegments", () => {
  it("解析 at 段", () => {
    expect(
      icqqElementsToSegments([{ type: "at", qq: "8596238" }]),
    ).toEqual([{ type: "at", data: { qq: "8596238", user_id: "8596238", id: "8596238" } }]);
  });

  it("解析 face 与 sface 段并保留表情文案标签", () => {
    expect(
      icqqElementsToSegments([
        { type: "face", id: 14, text: "微笑" },
        { type: "sface", id: 317, text: "[菜汪]" },
        { type: "face", id: 178 },
        { type: "sface", text: "[未知超级表情]" },
      ]),
    ).toEqual([
      { type: "face", data: { id: 14, name: "微笑" } },
      { type: "face", data: { id: 317, name: "[菜汪]" } },
      { type: "face", data: { id: 178 } },
      { type: "text", data: { text: "[未知超级表情]" } },
    ]);
  });

  it("语音优先使用可下载 URL，而不是 protobuf 私有引用", () => {
    expect(icqqElementsToSegments([{
      type: "record",
      file: "protobuf://opaque",
      url: "https://cdn.example/voice.silk",
    }])).toEqual([{
      type: "audio",
      data: { media: { kind: "url", value: "https://cdn.example/voice.silk" } },
    }]);
  });

  it("保留视频和文件的平台引用及元数据", () => {
    expect(icqqElementsToSegments([
      { type: "video", file: "protobuf://video", name: "clip.mp4", size: 12 },
      { type: "file", fid: "fid-1", name: "report.pdf", size: 34 },
    ])).toEqual([
      {
        type: "video",
        data: {
          media: { kind: "file", value: "protobuf://video", file_name: "clip.mp4", size: 12 },
        },
      },
      {
        type: "file",
        data: {
          media: { kind: "file", value: "fid-1", file_name: "report.pdf", size: 34 },
          name: "report.pdf",
        },
      },
    ]);
  });

  it("将原生 share 段归一为 canonical share", () => {
    expect(icqqElementsToSegments([{
      type: "share",
      title: "海阔天空",
      url: "https://music.163.com/#/song?id=387717",
      summary: "信乐团",
      image: "https://p1.music.126.net/cover.jpg",
      audio: "https://music.126.net/song.mp3",
      config: { appid: 100495085 },
    }])).toEqual([{
      type: "share",
      data: {
        title: "海阔天空",
        url: "https://music.163.com/#/song?id=387717",
        description: "信乐团",
        image: "https://p1.music.126.net/cover.jpg",
        audio: "https://music.126.net/song.mp3",
        config: { appid: 100495085 },
      },
    }]);
  });

  it("解析非转发、非引用的 json / light_app 富卡片为 canonical share", () => {
    const wechatNews = JSON.stringify({
      app: "com.tencent.structmsg",
      desc: "新闻",
      prompt: "[分享] 深度好文",
      meta: {
        news: {
          title: "深度好文",
          desc: "这是一篇微信文章摘要",
          jumpUrl: "https://mp.weixin.qq.com/s/abc123",
          preview: "//mmbiz.qpic.cn/cover.jpg",
          tag: "微信",
        },
      },
    });
    expect(icqqElementsToSegments([{ type: "json", data: wechatNews }])).toEqual([{
      type: "share",
      data: {
        title: "深度好文",
        description: "这是一篇微信文章摘要",
        url: "https://mp.weixin.qq.com/s/abc123",
        image: "https://mmbiz.qpic.cn/cover.jpg",
        source: "微信",
      },
    }]);

    const biliMiniApp = JSON.stringify({
      app: "com.tencent.miniapp_01",
      prompt: "[QQ小程序]哔哩哔哩",
      meta: {
        detail_1: {
          title: "哔哩哔哩",
          desc: "【UP主】视频教程",
          qqdocurl: "https://b23.tv/BV1xx411c7mD",
          preview: "https://i0.hdslb.com/bfs/archive/thumb.jpg",
        },
      },
    });
    expect(icqqElementsToSegments([{ type: "light_app", data: biliMiniApp }])).toEqual([{
      type: "share",
      data: {
        title: "哔哩哔哩",
        description: "【UP主】视频教程",
        url: "https://b23.tv/BV1xx411c7mD",
        image: "https://i0.hdslb.com/bfs/archive/thumb.jpg",
      },
    }]);

    const musicJson = JSON.stringify({
      app: "com.tencent.structmsg",
      view: "music",
      meta: {
        music: {
          title: "晴天",
          desc: "周杰伦",
          jumpUrl: "https://music.163.com/#/song?id=186016",
          musicUrl: "https://music.126.net/qingtian.mp3",
          preview: "https://p1.music.126.net/qingtian.jpg",
          tag: "网易云音乐",
        },
      },
    });
    expect(icqqElementsToSegments([{ type: "json", data: musicJson }])).toEqual([{
      type: "share",
      data: {
        title: "晴天",
        description: "周杰伦",
        url: "https://music.163.com/#/song?id=186016",
        image: "https://p1.music.126.net/qingtian.jpg",
        audio: "https://music.126.net/qingtian.mp3",
        source: "网易云音乐",
      },
    }]);
  });

  it("json / light_app 中 forward 与 reply 提取优先级高于富卡片解析", () => {
    const forwardJson = JSON.stringify({
      app: "com.tencent.multimsg",
      prompt: "[聊天记录]",
      meta: {
        detail: {
          resid: "FORWARD_RESID_123456",
          title: "群聊的聊天记录",
          desc: "Alice: hi",
        },
      },
    });
    expect(icqqElementsToSegments([{ type: "json", data: forwardJson }])).toEqual([{
      type: "forward",
      data: { id: "FORWARD_RESID_123456", resid: "FORWARD_RESID_123456" },
    }]);

    const replyJson = JSON.stringify({
      msgRefer: { msgId: "reply-msg-99" },
      meta: {
        news: {
          title: "不应误判为卡片",
          jumpUrl: "https://example.com/ignored",
        },
      },
    });
    expect(icqqElementsToSegments([{ type: "json", data: replyJson }])).toEqual([{
      type: "reply",
      data: { id: "reply-msg-99", message_id: "reply-msg-99" },
    }]);
  });
});

describe("resolveIcqqInboundMedia", () => {
  it("在 canonical 映射前解析 ICQQ 私有语音与视频引用", async () => {
    const getPttUrl = vi.fn(async () => "https://cdn.example/voice.silk");
    const getVideoUrl = vi.fn(async () => "https://cdn.example/video.mp4");
    const elements = [
      { type: "record", file: "protobuf://voice", fid: "ptt-1" },
      { type: "video", file: "protobuf://video", fid: "video-1", md5: "abcd" },
    ];

    await resolveIcqqInboundMedia(elements, { getPttUrl, getVideoUrl });

    expect(elements).toEqual([
      { type: "record", file: "protobuf://voice", fid: "ptt-1", url: "https://cdn.example/voice.silk" },
      { type: "video", file: "protobuf://video", fid: "video-1", md5: "abcd", url: "https://cdn.example/video.mp4" },
    ]);
  });

  it("解析失败时保留真实平台引用，不伪造 URL", async () => {
    const elements = [{ type: "record", file: "protobuf://voice" }];
    await resolveIcqqInboundMedia(elements, {
      getPttUrl: async () => { throw new Error("offline"); },
      getVideoUrl: async () => null,
    });
    expect(elements).toEqual([{ type: "record", file: "protobuf://voice" }]);
  });
});

describe("group temp session", () => {
  const groupTempPayload = {
    post_type: "message",
    message_type: "private",
    sub_type: "group",
    user_id: 1659488338,
    from_id: 1659488338,
    time: 1780049842,
    raw_message: "群临时会话 hi",
    message: [{ type: "text", text: "群临时会话 hi" }],
    sender: { user_id: 1659488338, nickname: "成员A", group_id: 123456789 },
    self_id: 8596238,
  } as const;

  it("isIcqqGroupTempPrivateMessage 识别 sub_type=group", () => {
    expect(isIcqqGroupTempPrivateMessage(groupTempPayload)).toBe(true);
    expect(isIcqqGroupTempPrivateMessage(ntPrivatePayload)).toBe(false);
  });

  it("resolveChannelFromIcqqMessage 映射为 private + parent.group", () => {
    expect(resolveChannelFromIcqqMessage(groupTempPayload)).toEqual({
      channelType: "private",
      channelId: "1659488338",
      channelParentGroupId: "123456789",
    });
  });

  it("normalizeIcqqInboundMessage 保留 parent 群上下文", () => {
    const normalized = normalizeIcqqInboundMessage(groupTempPayload as any);
    expect(normalized?.channelType).toBe("private");
    expect(normalized?.channelId).toBe("1659488338");
    expect(normalized?.channelParentGroupId).toBe("123456789");
  });
});


describe("isIcqqBotMentioned", () => {
  const uin = "10001";

  it("raw_message CQ 码命中本机 uin", () => {
    expect(isIcqqBotMentioned({ uin, rawMessage: "[CQ:at,qq=10001] 在吗" })).toBe(true);
    expect(isIcqqBotMentioned({ uin, rawMessage: "[CQ:at,qq=10001]" })).toBe(true);
  });

  it("raw_message CQ 码 @ 他人 / @all 不命中", () => {
    expect(isIcqqBotMentioned({ uin, rawMessage: "[CQ:at,qq=10002] 在吗" })).toBe(false);
    expect(isIcqqBotMentioned({ uin, rawMessage: "[CQ:at,qq=all]" })).toBe(false);
    expect(isIcqqBotMentioned({ uin, rawMessage: "普通消息" })).toBe(false);
  });

  it("QQ 频道 <@!uin> 形态命中", () => {
    expect(isIcqqBotMentioned({ uin, rawMessage: "<@!10001> 在吗" })).toBe(true);
    expect(isIcqqBotMentioned({ uin, rawMessage: "<@!10002> 在吗" })).toBe(false);
  });

  it("content at 段命中本机 uin", () => {
    const content = [
      { type: "at", data: { qq: "10001", user_id: "10001", id: "10001" } },
      { type: "text", data: { text: " 在吗" } },
    ];
    expect(isIcqqBotMentioned({ uin, content })).toBe(true);
    expect(
      isIcqqBotMentioned({
        uin,
        content: [{ type: "at", data: { qq: "10002" } }],
      }),
    ).toBe(false);
    expect(
      isIcqqBotMentioned({
        uin,
        content: [{ type: "at", data: { qq: "all" } }],
      }),
    ).toBe(false);
  });

  it("uin 为空时不命中", () => {
    expect(isIcqqBotMentioned({ uin: "", rawMessage: "[CQ:at,qq=10001]" })).toBe(false);
  });
});

describe('ICQQ sticker media', () => {
  it('keeps asface images on the image path', () => {
    expect(icqqElementsToSegments([{ type: 'image', asface: true, url: 'https://example.com/sticker.gif' }]))
      .toMatchObject([{ type: 'image', data: { media: { kind: 'url', value: 'https://example.com/sticker.gif' } } }]);
  });

  it('maps bface identifiers to a GIF while preserving the label', () => {
    expect(icqqElementsToSegments([{ type: 'bface', file: 'A'.repeat(32) + 'B'.repeat(32) + '123', text: '不搭理我' }]))
      .toEqual([
        { type: 'image', data: { media: { kind: 'url', value: `https://gxh.vip.qq.com/club/item/parcel/item/aa/${'a'.repeat(32)}/raw300.gif`, mime_type: 'image/gif' } } },
        { type: 'text', data: { text: '不搭理我' } },
      ]);
  });

  it.each(['../../secret', 'A'.repeat(32), 'https://example.com/image.gif'])('does not treat malformed bface file %s as a path', (file) => {
    expect(icqqElementsToSegments([{ type: 'bface', file, text: '表情' }]))
      .toEqual([{ type: 'text', data: { text: '表情' } }]);
  });

  it('deduplicates companion fallback text matching bface label (both before and after)', () => {
    const file = 'A'.repeat(32) + 'B'.repeat(32) + '123';
    const imageSeg = { type: 'image', data: { media: { kind: 'url', value: `https://gxh.vip.qq.com/club/item/parcel/item/aa/${'a'.repeat(32)}/raw300.gif`, mime_type: 'image/gif' } } };
    expect(icqqElementsToSegments([
      { type: 'bface', file, text: '[动画表情]' },
      { type: 'text', text: '[动画表情]' },
    ])).toEqual([
      imageSeg,
      { type: 'text', data: { text: '[动画表情]' } },
    ]);
    expect(icqqElementsToSegments([
      { type: 'text', text: '[动画表情]' },
      { type: 'bface', file, text: '[动画表情]' },
    ])).toEqual([
      { type: 'text', data: { text: '[动画表情]' } },
      imageSeg,
    ]);
  });
});

describe("Inbound reply segment quote source preservation", () => {
  it("preserves senderName (card > nickname > user_id) and string summary from data.source", () => {
    const content = resolveInboundContent({
      post_type: "message",
      user_id: 20001,
      time: 1780306622,
      message_type: "group",
      group_id: 201193925,
      message: [{ type: "text", text: "同意" }],
      raw_message: "同意",
      source: {
        message_id: "quoted-str-1",
        user_id: 10001,
        sender: { user_id: 10001, nickname: "Alice", card: "群昵称Alice" },
        message: "  第一行\n第二行   正文  ",
      },
    } as any);

    expect(content[0]).toEqual({
      type: "reply",
      data: {
        message_id: "quoted-str-1",
        senderName: "群昵称Alice",
        summary: "第一行 第二行 正文",
      },
    });
    expect(
      promoteInboundMessagePayload({ segments: content }, undefined),
    ).toMatchObject({
      replyTo: { id: "quoted-str-1" },
    });
  });

  it("extracts concise summary from element-array source.message and enriches existing reply element", () => {
    const content = resolveInboundContent({
      post_type: "message",
      user_id: 20001,
      time: 1780306622,
      message_type: "group",
      group_id: 201193925,
      message: [
        { type: "reply", id: "quoted-arr-1" },
        { type: "text", text: "看到了" },
      ],
      raw_message: "看到了",
      source: {
        message_id: "quoted-arr-1",
        sender: { user_id: 10002, nickname: "Bob" },
        message: [
          { type: "text", text: "看这张图 " },
          { type: "image", url: "https://example.com/a.jpg" },
          { type: "video", url: "https://example.com/b.mp4" },
          { type: "record", file: "voice.amr" },
          { type: "file", name: "report.pdf" },
          { type: "forward", id: "res-1" },
          { type: "face", id: 14 },
        ],
      },
    } as any);

    expect(content[0]).toEqual({
      type: "reply",
      data: {
        message_id: "quoted-arr-1",
        senderName: "Bob",
        summary: "看这张图 [图片][视频][语音][文件:report.pdf][聊天记录][表情]",
      },
    });
    expect(content[1]).toEqual({ type: "text", data: { text: "看到了" } });
  });

  it("falls back to raw_message and truncates summary at 200 chars", () => {
    const longText = "很".repeat(250);
    const meta = extractQuoteMetaFromIcqqSource({
      user_id: 10003,
      raw_message: `${longText}[CQ:image,file=abc.jpg]`,
    });
    expect(meta.senderName).toBe("10003");
    expect(meta.summary).toHaveLength(200);
    expect(meta.summary).toBe("很".repeat(200));

    const cqMeta = extractQuoteMetaFromIcqqSource({
      sender: { nickname: "Carol" },
      raw_message: "附件 [image:https://example.com/a.png]",
    });
    expect(cqMeta).toEqual({
      senderName: "Carol",
      summary: "附件 [图片]",
    });
  });

  it("leaves reply segment without senderName/summary when source is absent", () => {
    const content = resolveInboundContent({
      post_type: "message",
      user_id: 20001,
      time: 1780306622,
      message_type: "group",
      group_id: 201193925,
      message: [
        { type: "reply", id: "quoted-no-source" },
        { type: "text", text: "你好" },
      ],
      raw_message: "你好",
    } as any);

    expect(content[0]).toEqual({
      type: "reply",
      data: { message_id: "quoted-no-source" },
    });
  });
});
