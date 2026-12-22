import type { JSX as BaseJSX, JSXAttributes, JSXRenderable, HtmlProps } from '@zhin.js/jsx';
import type { MediaRef, ForwardSegment, ShareSegment } from '@zhin.js/im-contract';
import type { ButtonProps, ImageProps, MentionProps, FaceProps, TextProps, MarkdownProps } from './message-tags.js';
import type { AudioSegment, VideoSegment, FileSegment } from '../built/segment-contract/types.js';
import type { KeyboardSegmentData, ActionSegmentData } from '../built/interactive-segments/types.js';

type MediaProps = { readonly media: MediaRef; readonly duration?: number; readonly alt?: string; readonly name?: string };
type HtmlInputProps = Omit<HtmlProps, 'children'> & (
  | { readonly html: string; readonly children?: never }
  | { readonly children?: HtmlProps['children']; readonly html?: never }
);

/**
 * `<card title="…">children</card>` lays the title, optional content and children (text, images,
 * buttons) out in order on every platform; `<card {...payload} />` without children is the
 * platform's own card payload, passed through to the adapter.
 */
type CardTagProps =
  | (Readonly<Record<string, unknown>> & { readonly children?: never })
  | { readonly title?: string; readonly content?: string; readonly children: JSXRenderable };

/** Lowercase tags mirror Segment.type and its data fields, with typed creation helpers. */
export interface MessageTagProps {
  text: TextProps;
  image: ImageProps | { readonly media: MediaRef; readonly alt?: string };
  mention: MentionProps;
  face: FaceProps;
  audio: AudioSegment['data'];
  video: VideoSegment['data'];
  file: FileSegment['data'];
  record: MediaProps;
  voice: MediaProps;
  reply: { readonly message_id: string };
  forward: ForwardSegment['data'];
  share: ShareSegment['data'];
  dice: { readonly result?: number };
  rps: { readonly result?: number };
  card: CardTagProps;
  button: ButtonProps;
  keyboard: KeyboardSegmentData;
  action: ActionSegmentData;
  html: HtmlInputProps;
  markdown: MarkdownProps;
  link: { readonly url: string; readonly text?: string };
  qrcode: { readonly text: string; readonly width?: number; readonly margin?: number; readonly errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H'; readonly small?: boolean };
  tts: { readonly text: string; readonly voice?: string; readonly provider?: string };
}

/** Compiler namespace shared by both production and development runtime entrypoints. */
export namespace JSX {
  export type Element = BaseJSX.Element;
  export type ElementType = BaseJSX.ElementType;
  export interface ElementChildrenAttribute { children: {}; }
  export interface IntrinsicAttributes { key?: string | number; }
  export interface IntrinsicElements extends MessageTagProps {
    // HTML children and plugin-registered component names also use string tags.
    [name: string]: JSXAttributes | MessageTagProps[keyof MessageTagProps];
  }
}
