import { jsx, renderToHtml, type JSXElement, type JSXNode } from "@zhin.js/jsx";
import {
  AURORA_DARK_THEME,
  AURORA_LIGHT_THEME,
  Badge,
  BarChart,
  BarRow,
  Button,
  CARD_SKINS,
  Card,
  CardCanvas,
  CardFooter,
  CardHeader,
  Checkbox,
  CYBER_NEON_THEME,
  createCardTheme,
  DARK_THEME,
  DEFAULT_THEME,
  EDITORIAL_THEME,
  EmptyState,
  KvGrid,
  LIQUID_GLASS_THEME,
  MarkdownView,
  MetricBlock,
  QuoteCard,
  RadarChart,
  Radio,
  SAKURA_THEME,
  Section,
  StatChip,
  Switch,
  Table,
  ThemeProvider,
  UsageBar,
} from "../src/index.js";

const withTheme = (
  theme: Parameters<typeof ThemeProvider>[0]["theme"],
  children: JSXNode
) => jsx(ThemeProvider, { theme, children });

describe("component theme scopes", () => {
  it("inherits tokens and CSS keys through nested providers", async () => {
    const html = await renderToHtml(
      withTheme(
        {
          palette: { text: "#123456", accentSwap: "#111111" },
          typography: { fontFamily: "Inter", sizes: { title: 31 } },
          style: { letterSpacing: "1px", opacity: 0.8 },
          components: { Badge: { padding: "2px", border: "1px solid red" } },
        },
        withTheme(
          {
            palette: { accentSwap: "#654321" },
            style: { opacity: 0.4 },
            components: { Badge: { padding: "4px" } },
          },
          [
            jsx(CardHeader, { title: "标题" }),
            jsx(Badge, { children: "已继承" }),
          ]
        )
      )
    );
    expect(html).toContain("font-family: Inter");
    expect(html).toContain("font-size: 31px");
    expect(html).toContain("color: #123456");
    expect(html).toContain("color: #654321");
    expect(html).toContain("letter-spacing: 1px");
    expect(html).toContain("opacity: 0.4");
    expect(html).toContain("padding: 4px");
    expect(html).toContain("border: 1px solid red");
    expect(html).not.toContain("padding: 2px");
  });

  it("keeps parallel themes independent when the same lazy tree is reused", async () => {
    const shared = jsx(CardHeader, {
      title: "共享树",
      badge: jsx(Badge, { children: "在线" }),
    });
    const [red, blue] = await Promise.all([
      renderToHtml(
        withTheme({ palette: { text: "red", accentSwap: "salmon" } }, shared)
      ),
      renderToHtml(
        withTheme({ palette: { text: "blue", accentSwap: "skyblue" } }, shared)
      ),
    ]);
    expect(red).toContain("color: red");
    expect(red).toContain("color: salmon");
    expect(red).not.toContain("skyblue");
    expect(blue).toContain("color: blue");
    expect(blue).toContain("color: skyblue");
    expect(blue).not.toContain("salmon");
    expect(await renderToHtml(shared)).toContain("color: #0f172a");
  });

  it("themes children produced by async user components and evaluates each once", async () => {
    const asynchronous = vi.fn(async () => {
      await Promise.resolve();
      return jsx(CardHeader, {
        title: "异步标题",
        badge: jsx(Badge, { children: Promise.resolve("异步徽标") }),
      });
    });
    const synchronous = vi.fn(() =>
      jsx(Section, { title: "分区", children: jsx(asynchronous, {}) })
    );
    const html = await renderToHtml(
      withTheme(
        {
          palette: { text: "#abcdef", accentSwap: "#fedcba" },
          typography: { sizes: { title: 29 } },
        },
        jsx(synchronous, {})
      )
    );
    expect(html).toContain("color: #abcdef");
    expect(html).toContain("color: #fedcba");
    expect(html).toContain("font-size: 29px");
    expect(html).toContain("异步徽标");
    expect(asynchronous).toHaveBeenCalledTimes(1);
    expect(synchronous).toHaveBeenCalledTimes(1);
  });

  it("retains a nested theme after an async component returns a provider", async () => {
    const child = async (): Promise<JSXElement> =>
      withTheme(
        { palette: { text: "purple" } },
        jsx(CardHeader, { title: "内层" })
      );
    const html = await renderToHtml(
      withTheme(
        { palette: { text: "orange" }, typography: { sizes: { title: 28 } } },
        jsx(child, {})
      )
    );
    expect(html).toContain("color: purple");
    expect(html).not.toContain("color: orange");
    expect(html).toContain("font-size: 28px");
  });

  it("applies global defaults, component styles and local root overrides in order", async () => {
    const html = await renderToHtml(
      withTheme(
        {
          palette: { card: "linear-gradient(135deg, #fff, #eef)" },
          border: { width: 2, style: "dashed" },
          radii: { card: 24 },
          spacing: { cardPadding: "30px" },
          style: { background: "pink", marginTop: 9 },
          components: { Card: { background: "gold", borderRadius: 32 } },
        },
        jsx(Card, {
          custom: {
            style: {
              background: "linear-gradient(90deg, red, blue)",
              "border-radius": 0,
              padding: 0,
              boxShadow: "none",
            },
          },
          children: "局部",
        })
      )
    );
    expect(html).toContain("background: linear-gradient(90deg, red, blue)");
    expect(html).toContain("box-sizing: border-box");
    expect(html).toContain("border-radius: 0");
    expect(html).toContain("padding: 0");
    expect(html).toContain("box-shadow: none");
    expect(html).toContain("margin-top: 9px");
    expect(html).toContain("border: 2px dashed");
    expect(html).not.toContain("background: gold");
    expect(html).not.toContain("background: pink");
    expect(html).not.toMatch(/\s(?:custom|theme|palette)=/);
  });

  it("applies a composite component override to its delegated visual root", async () => {
    const html = await renderToHtml(
      withTheme(
        { components: { EmptyState: { borderRadius: 27 } } },
        jsx(EmptyState, {
          custom: {
            style: { padding: 0, background: "beige" },
            text: { message: jsx("b", { children: "没有数据" }) },
          },
        })
      )
    );
    expect(html).toContain("background: beige");
    expect(html).toContain("border-radius: 27px");
    expect(html).toContain("padding: 0");
    expect(html).toContain("<b>没有数据</b>");
  });

  it("preserves node-valued default text, zero overrides and escaping", async () => {
    const html = await renderToHtml(
      withTheme(
        {
          text: {
            unavailable: jsx("b", { children: "<未采样>" }),
            emptyState: jsx("i", { children: "等待" }),
            rankSeparator: jsx("span", { children: "：" }),
            quoteOpen: "[",
            quoteClose: "]",
            reasonSeparator: jsx("em", { children: " / " }),
            indexPrefix: "编号 ",
          },
        },
        [
          jsx(UsageBar, {}),
          jsx(EmptyState, {}),
          jsx(BarRow, {
            rank: 1,
            label: jsx("b", { children: "用户" }),
            value: 2,
            percent: 50,
          }),
          jsx(QuoteCard, {
            index: 1,
            content: jsx("b", { children: "内容" }),
            author: "QA",
            reason: "通过",
          }),
          jsx(CardHeader, {
            title: "旧标题",
            custom: {
              text: { title: 0, badge: jsx(Badge, { children: "<安全>" }) },
            },
          }),
        ]
      )
    );
    expect(html).toContain("<b>&lt;未采样&gt;</b>");
    expect(html).toContain("<i>等待</i>");
    expect(html).toContain("1<span>：</span><b>用户</b>");
    expect(html).toContain("[<b>内容</b>]");
    expect(html).toContain("QA<em> / </em>通过");
    expect(html).toContain("编号 1");
    expect(html).toContain("&lt;安全&gt;");
    expect(html).not.toContain("旧标题");
    expect(html).toMatch(/>0<\/div>/);
    expect(html).not.toContain("[object Object]");
  });

  it("allows null and zero local text overrides instead of falling back", async () => {
    const html = await renderToHtml([
      jsx(Badge, { children: "fallback", custom: { text: { text: null } } }),
      jsx(Badge, { children: "fallback", custom: { text: { text: 0 } } }),
      jsx(UsageBar, { percent: 42, custom: { text: { label: null } } }),
    ]);
    expect(html).not.toContain("fallback");
    expect(html).not.toContain("42.0%");
    expect(html).toMatch(/>0<\/div>/);
  });

  it("themes canvas gradients and chart labels, accents and SVG strokes", async () => {
    const html = await renderToHtml(
      withTheme(
        {
          palette: {
            canvas: "linear-gradient(90deg, #eee, #fff)",
            accentMem: "teal",
            textMuted: "navy",
            divider: "silver",
          },
          typography: { sizes: { tiny: 14 } },
          text: { chartTicks: [jsx("b", { children: "早" }), "中", "晚"] },
        },
        jsx(CardCanvas, {
          children: [
            jsx(BarChart, { values: [1, 2, 3] }),
            jsx(RadarChart, { labels: ["A", "B", "C"], values: [1, 2, 3] }),
          ],
        })
      )
    );
    expect(html).toContain("background: linear-gradient(90deg, #eee, #fff)");
    expect(html).toContain("background: teal");
    expect(html).toContain("color: navy");
    expect(html).toContain("font-size: 14px");
    expect(html).toContain('stroke="silver"');
    expect(html).toContain("<b>早</b>");
  });

  it("scales component spacing while preserving explicit local values", async () => {
    const html = await renderToHtml(
      withTheme(
        { spacing: { scale: 2, cardPadding: "10px", sectionGap: 7 } },
        jsx(Card, {
          custom: { style: { marginTop: 3 } },
          children: jsx(Section, { title: "间距", children: "内容" }),
        })
      )
    );
    expect(html).toContain("padding: 20px");
    expect(html).toContain("margin: 14px 0");
    expect(html).not.toContain("gap: 14px");
    expect(html).toContain("margin-top: 3px");
    await expect(
      renderToHtml(withTheme({ spacing: { scale: -1 } }, "无效"))
    ).rejects.toThrow("finite and non-negative");
  });

  it("rejects circular trees and self-resolving thenables without hanging", async () => {
    const cycle: JSXNode[] = [];
    cycle.push(cycle);
    await expect(renderToHtml(withTheme({}, cycle))).rejects.toThrow(
      "Circular"
    );
    const thenable = {
      then(resolve: (node: JSXNode) => void) {
        resolve(thenable as unknown as JSXNode);
      },
    };
    await expect(
      renderToHtml(withTheme({}, thenable as unknown as JSXNode))
    ).rejects.toThrow("Circular");
    const loop = (): JSXNode => jsx(loop, {});
    await expect(
      renderToHtml(withTheme({}, jsx(loop, {})), { maxDepth: 20 })
    ).rejects.toThrow(/depth/);
  });

  it("builds light, dark, and white-label brand themes via createCardTheme and renders CardFooter", async () => {
    const dark = createCardTheme({ mode: "dark", accent: "#38bdf8", brandName: "Zhin Cloud", brandTagline: "Dark" });
    expect(dark.palette.card).toBe(DARK_THEME.palette.card);
    expect(dark.palette.accentMem).toBe("#38bdf8");
    expect(dark.code.theme).toBe("github-dark");
    expect(dark.brand).toEqual({ name: "Zhin Cloud", tagline: "Dark", accent: "#38bdf8" });

    const brand = createCardTheme({ mode: "light", accent: "#0d9488", brandName: "ACME Bot", brandTagline: "v1" });
    const html = await renderToHtml(
      withTheme(
        brand,
        jsx(Card, {
          children: [
            jsx(CardHeader, { title: "状态", badge: "在线" }),
            jsx(CardFooter, {}),
          ],
        })
      )
    );
    expect(html).toContain("#0d9488");
    expect(html).toContain("ACME Bot");
    expect(html).toContain("v1");

    // Invalid hex falls back safely without throwing
    const safe = createCardTheme({ accent: "not-a-color" });
    expect(safe.palette.accentMem).toBe("#06b6d4");
  });

  it("renders Aurora light/dark presets and C-end primitives (aurora CardHeader with rainbow avatar, icon Section, KvGrid, stacked MetricBlock)", async () => {
    const aurora = createCardTheme({ mode: "aurora" });
    const auroraDark = createCardTheme({ mode: "aurora-dark" });
    expect(aurora.palette.canvas).toBe(AURORA_LIGHT_THEME.palette.canvas);
    expect(auroraDark.palette.canvas).toBe(AURORA_DARK_THEME.palette.canvas);

    const html = await renderToHtml(
      withTheme(
        aurora,
        jsx(CardCanvas, {
          children: [
            jsx(CardHeader, {
              variant: "aurora",
              title: "知音工作台",
              subtitle: "ICQQ · 8596238",
              avatar: "https://example.com/avatar.png",
              badge: "10/10 在线",
              statusDot: true,
              right: "18h 40m",
            }),
            jsx(StatChip, { value: "578", label: "好友", align: "center", valueFirst: true }),
            jsx(Section, {
              title: "消息活动",
              variant: "panel",
              icon: jsx("span", { children: "⚡" }),
              extra: jsx(Badge, { accent: "#06b6d4", children: "+4.2/min" }),
              children: jsx(KvGrid, {
                items: [
                  { label: "接收", value: "5,884", accent: "#0f766e" },
                  { label: "丢包", value: "0", accent: "#ec4899" },
                ],
              }),
            }),
            jsx(MetricBlock, {
              layout: "stacked",
              label: "CPU 使用率",
              percent: 24,
              gradient: ["#06b6d4", "#6366f1"],
              detailLeft: "Apple M4",
              detailRight: "10 核",
            }),
          ],
        })
      )
    );
    expect(html).toContain("https://example.com/avatar.png");
    expect(html).toContain("18h 40m");
    expect(html).toContain("⚡");
    expect(html).toContain("grid-template-columns: repeat(2,minmax(0,1fr))");
    expect(html).toContain("linear-gradient(90deg, #06b6d4, #6366f1)");
    expect(html).toContain("Apple M4");
    expect(html).toContain("10 核");
    expect(html).toContain("+4.2/min");
  });

  it("supports named C-end card skins (liquid-glass, cyber-neon, editorial, sakura) via createCardTheme", async () => {
    expect(Object.keys(CARD_SKINS)).toEqual([
      "aurora",
      "aurora-dark",
      "liquid-glass",
      "cyber-neon",
      "editorial",
      "sakura",
    ]);

    const liquid = createCardTheme({ skin: "liquid-glass", brandName: "Zhin" });
    const cyber = createCardTheme({ skin: "cyber-neon", accent: "#22d3ee" });
    const editorial = createCardTheme({ skin: "editorial" });
    const sakura = createCardTheme({ skin: "sakura" });

    expect(liquid.palette.text).toBe(LIQUID_GLASS_THEME.palette.text);
    expect(cyber.code.theme).toBe("github-dark");
    expect(cyber.palette.accentMem).toBe("#22d3ee");
    expect(editorial.surface?.frosted).toBe(false);
    expect(sakura.palette.accentMem).toBe(SAKURA_THEME.palette.accentMem);

    const [liquidHtml, cyberHtml, editorialHtml, sakuraHtml] = await Promise.all([
      renderToHtml(
        withTheme(
          liquid,
          jsx(CardCanvas, {
            children: jsx(Card, {
              children: [
                jsx(CardHeader, { title: "Liquid Glass", badge: "在线" }),
                jsx(CardFooter, {}),
              ],
            }),
          })
        )
      ),
      renderToHtml(
        withTheme(
          cyber,
          jsx(CardCanvas, {
            children: jsx(Card, {
              children: jsx(CardHeader, { title: "Cyber Neon", badge: "LIVE" }),
            }),
          })
        )
      ),
      renderToHtml(
        withTheme(
          editorial,
          jsx(CardCanvas, {
            children: jsx(Card, {
              children: [
                jsx(CardHeader, { title: "Editorial Paper" }),
                jsx(CardFooter, { left: "Zhin Press" }),
              ],
            }),
          })
        )
      ),
      renderToHtml(
        withTheme(
          sakura,
          jsx(CardCanvas, {
            children: jsx(Card, {
              children: jsx(CardHeader, { title: "Sakura Glass" }),
            }),
          })
        )
      ),
    ]);

    expect(liquidHtml).toContain("blur(24px)");
    expect(liquidHtml).toContain("Zhin");
    expect(cyberHtml).toContain("#060914");
    expect(cyberHtml).toContain("rgba(56,189,248,0.26)");
    expect(editorialHtml).toContain("#fffdf9");
    expect(editorialHtml).not.toContain("backdrop-filter");
    expect(sakuraHtml).toContain("#fff1f5");

    // Explicit palette.canvas override clears inherited skin canvasBg gradient
    const customCanvasHtml = await renderToHtml(
      withTheme(
        createCardTheme({
          skin: "liquid-glass",
          overrides: { palette: { canvas: "#123456" } },
        }),
        jsx(CardCanvas, { children: "custom" })
      )
    );
    expect(customCanvasHtml).toContain("background: #123456");
    expect(customCanvasHtml).not.toContain("#dff4ff");

    // Audit regression checks across skins:
    // 1. Checkbox/Radio SVG fill must never receive a CSS linear-gradient(...)
    // 2. Switch unchecked thumb uses high-contrast text color in cyber-neon
    // 3. Editorial MarkdownView blockquote & CardHeader badge do not emit frosted glass
    // 4. Section panel & Table respect theme.surface frosted blur
    const [cyberControlsHtml, editorialRichHtml, liquidPanelTableHtml] = await Promise.all([
      renderToHtml(
        withTheme(cyber, [
          jsx(Checkbox, { checked: false, label: "A" }),
          jsx(Radio, { checked: false, label: "B" }),
          jsx(Switch, { checked: false, label: "C" }),
        ])
      ),
      renderToHtml(
        withTheme(editorial, [
          jsx(CardHeader, { title: "日报", badge: "已发布" }),
          jsx(MarkdownView, { source: "> 引用内容" }),
        ])
      ),
      renderToHtml(
        withTheme(liquid, [
          jsx(Section, { title: "面板", variant: "panel", children: "ok" }),
          jsx(Table, { headers: ["列"], rows: [["值"]] }),
        ])
      ),
    ]);

    expect(cyberControlsHtml).not.toContain('fill="linear-gradient');
    expect(cyberControlsHtml).toContain(`fill="${cyber.palette.text}"`);
    expect(editorialRichHtml).not.toContain("backdrop-filter");
    expect(editorialRichHtml).not.toContain("rgba(255,255,255,0.82)");
    expect(liquidPanelTableHtml).toContain("blur(14px)");

    // Round-2 regression checks:
    // 1. Nested ThemeProvider switching from editorial -> DARK_THEME or cyber-neon -> DEFAULT_THEME does not leak surface
    const [editorialToDarkHtml, cyberToDefaultHtml] = await Promise.all([
      renderToHtml(
        withTheme(
          EDITORIAL_THEME,
          withTheme(
            DARK_THEME,
            jsx(Card, {
              children: [
                jsx(CardHeader, { title: "暗色嵌套" }),
                jsx(CardFooter, { left: "Zhin" }),
              ],
            })
          )
        )
      ),
      renderToHtml(
        withTheme(
          CYBER_NEON_THEME,
          withTheme(
            DEFAULT_THEME,
            jsx(Card, {
              children: [
                jsx(CardHeader, { title: "浅色嵌套" }),
                jsx(CardFooter, { left: "Zhin" }),
              ],
            })
          )
        )
      ),
    ]);
    expect(editorialToDarkHtml).not.toContain("#faf6ee");
    expect(editorialToDarkHtml).not.toContain("#f8f4ec");
    expect(cyberToDefaultHtml).not.toContain("rgba(15,23,42,0.62)");
    expect(cyberToDefaultHtml).not.toContain("rgba(15,23,42,0.52)");

    // 2. Custom dark accent on cyber-neon computes high-contrast white onAccent
    const cyberDarkAccent = createCardTheme({ skin: "cyber-neon", accent: "#1d4ed8" });
    expect(cyberDarkAccent.palette.onAccent).toBe("#ffffff");
    const cyberBtnHtml = await renderToHtml(
      withTheme(cyberDarkAccent, jsx(Button, { children: "确认" }))
    );
    expect(cyberBtnHtml).toContain("color: #ffffff");

    // 3. Overrides surface.frosted = false removes backdrop-filter on cyber-neon
    const cyberFlatHtml = await renderToHtml(
      withTheme(
        createCardTheme({ skin: "cyber-neon", overrides: { surface: { frosted: false } } }),
        jsx(Card, {
          children: [
            jsx(CardHeader, { title: "无模糊", avatar: "https://example.com/a.png" }),
            jsx(Section, { title: "面板", variant: "panel", children: "ok" }),
            jsx(Table, { headers: ["列"], rows: [["值"]] }),
            jsx(MarkdownView, { source: "> 引用" }),
            jsx(CardFooter, { left: "Zhin" }),
          ],
        })
      )
    );
    expect(cyberFlatHtml).not.toContain("backdrop-filter");
    expect(cyberFlatHtml).toContain("linear-gradient(135deg, #22d3ee 0%, #a855f7 52%, #f43f5e 100%)");
  });
});
