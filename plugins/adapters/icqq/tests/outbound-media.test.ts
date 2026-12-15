import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import {
  prepareIcqqOutboundMedia,
  resolveIcqqOutboundMediaMode,
} from "../src/outbound-media.js";

describe("resolveIcqqOutboundMediaMode", () => {
  it("无配置时默认 file", () => {
    expect(resolveIcqqOutboundMediaMode({})).toBe("file");
  });

  it("显式 outboundMedia 优先", () => {
    expect(resolveIcqqOutboundMediaMode({ outboundMedia: "base64" })).toBe("base64");
    expect(resolveIcqqOutboundMediaMode({ outboundMedia: "file" })).toBe("file");
  });
});

describe("materializeOutboundBase64", () => {
  it("base64 模式不落盘", () => {
    const seg = {
      type: "image" as const,
      data: { media: { kind: "base64", value: "YQ==" } },
    };
    const prepared = prepareIcqqOutboundMedia([seg], "base64");
    const out = prepared.content as typeof seg[];
    expect(out[0]).toBe(seg);
    prepared.dispose();
  });

  it("file 模式把 canonical MediaRef base64 落盘并改写为 path 引用", () => {
    const seg = {
      type: "image" as const,
      data: { media: { kind: "base64", value: "YQ==", mime_type: "image/png" } },
    };
    const prepared = prepareIcqqOutboundMedia([seg], "file");
    const out = prepared.content as typeof seg[];
    const data = (out[0] as typeof seg).data as Record<string, unknown>;
    const media = data.media as { kind: string; value: string };
    expect(media.kind).toBe("path");
    expect(media.value).toContain("zhin-icqq-outbound");
    expect(data.file).toBeUndefined();
    expect(data.url).toBeUndefined();
    expect(fs.existsSync(media.value)).toBe(true);
    prepared.dispose();
    expect(fs.existsSync(media.value)).toBe(false);
  });

  it("file 模式无 canonical MediaRef 的段不物化（原样保留，由 CQ 序列化丢弃）", () => {
    const seg = { type: "image" as const, data: { base64: "YQ==" } };
    const prepared = prepareIcqqOutboundMedia([seg], "file");
    const out = prepared.content as typeof seg[];
    expect(out[0]).toBe(seg);
    prepared.dispose();
  });

  it("file 模式支持将 file 段的 data: URL 与 base64 落盘并保留安全文件名", () => {
    const dataUrlSeg = {
      type: "file" as const,
      data: {
        name: "report.pdf",
        media: { kind: "url", value: "data:application/pdf;base64,JVBERi0xLjQ=" },
      },
    };
    const base64Seg = {
      type: "file" as const,
      data: {
        filename: "../../nested/hello.txt",
        media: { kind: "base64", value: "SGVsbG8=" },
      },
    };
    const prepared = prepareIcqqOutboundMedia([dataUrlSeg, base64Seg], "file");
    const out = prepared.content as Array<{ type: string; data: Record<string, unknown> }>;
    const firstMedia = out[0]!.data.media as { kind: string; value: string; file_name?: string };
    const secondMedia = out[1]!.data.media as { kind: string; value: string; file_name?: string };

    expect(firstMedia.kind).toBe("path");
    expect(firstMedia.value.endsWith("/report.pdf")).toBe(true);
    expect(firstMedia.file_name).toBe("report.pdf");
    expect(fs.readFileSync(firstMedia.value, "utf8")).toBe("%PDF-1.4");

    expect(secondMedia.kind).toBe("path");
    expect(secondMedia.value.endsWith("/hello.txt")).toBe(true);
    expect(out[1]!.data.name).toBe("hello.txt");
    expect(fs.readFileSync(secondMedia.value, "utf8")).toBe("Hello");

    prepared.dispose();
    expect(fs.existsSync(firstMedia.value)).toBe(false);
    expect(fs.existsSync(secondMedia.value)).toBe(false);
  });

  it("file 模式为 audio / record / video 的 data: URL 保留正确文件扩展名", () => {
    const segments = [
      { type: "record" as const, data: { media: { kind: "url", value: "data:audio/webm;codecs=opus;base64,SGVsbG8=" } } },
      { type: "audio" as const, data: { media: { kind: "url", value: "data:audio/ogg;codecs=opus;base64,SGVsbG8=" } } },
      { type: "audio" as const, data: { media: { kind: "url", value: "data:audio/mpeg;base64,SGVsbG8=" } } },
      { type: "video" as const, data: { media: { kind: "url", value: "data:video/mp4;base64,SGVsbG8=" } } },
      { type: "video" as const, data: { media: { kind: "url", value: "data:video/webm;base64,SGVsbG8=" } } },
    ];
    const prepared = prepareIcqqOutboundMedia(segments, "file");
    const out = prepared.content as Array<{ type: string; data: { media: { kind: string; value: string } } }>;

    expect(out[0]!.data.media.value.endsWith(".webm")).toBe(true);
    expect(out[1]!.data.media.value.endsWith(".ogg")).toBe(true);
    expect(out[2]!.data.media.value.endsWith(".mp3")).toBe(true);
    expect(out[3]!.data.media.value.endsWith(".mp4")).toBe(true);
    expect(out[4]!.data.media.value.endsWith(".webm")).toBe(true);
    for (const seg of out) {
      expect(seg.data.media.kind).toBe("path");
      expect(fs.existsSync(seg.data.media.value)).toBe(true);
    }

    prepared.dispose();
    for (const seg of out) {
      expect(fs.existsSync(seg.data.media.value)).toBe(false);
    }
  });
});
