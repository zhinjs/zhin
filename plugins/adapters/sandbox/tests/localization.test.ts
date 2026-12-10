import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import * as inboundSyntax from '../src/inbound-syntax.js';
import { sandboxText, sandboxEnglish } from '../pages/index/messages.js';
import * as traces from '../pages/index/agentTrace.js';
import * as playground from '../pages/index/playgroundState.js';
import * as transport from '../pages/index/sandboxTransport.js';
import * as sandboxMedia from '../pages/index/sandboxMedia.js';
import * as chatIdentity from '../pages/index/chatIdentity.js';
import { createWorkspaceDirectoryController } from '../pages/index/workspaceDirectoryState.js';

it('labels the conversation workspace and its existing details entry in both locales', () => {
  for (const [source, english] of [
    ['会话', 'Conversations'],
    ['会话列表', 'Conversation list'],
    ['新建会话', 'New conversation'],
    ['对话与轨迹', 'Conversation and trace'],
    ['运行检查', 'Inspect'],
    ['发送身份', 'Identity'],
    ['运行环境', 'Environment'],
    ['运行记录', 'Run log'],
    ['运行检查与配置', 'Inspector & settings'],
  ]) {
    expect(sandboxText('zh-CN', source!)).toBe(source);
    expect(sandboxText('en', source!)).toBe(english);
  }
});

it('localizes authored trace copy while retaining task content, identity and ISO timestamps', () => {
  const snapshot = {sessionKey:'sandbox:test:group:room',latestSequence:2,activeTurnIds:[],events:[
    {sequence:1,recordedAt:1700000000000,sessionKey:'sandbox:test:group:room',turnId:'run-1',type:'turn_start',data:{}},
    {sequence:2,recordedAt:1700000001000,sessionKey:'sandbox:test:group:room',turnId:'run-1',type:'turn_end',data:{}},
  ]};
  const source = JSON.stringify(snapshot);
  const report = traces.buildAgentRunReport(snapshot, {sessionName:'用户会话 {0}', taskPrompt:'保留原始正文',workingDirectory:'/tmp/用户'},'en');
  expect(report).toContain('# Agent run report');
  expect(report).toContain('用户会话 {0}'); expect(report).toContain('保留原始正文');
  expect(report).toContain('2023-11-14T22:13:20.000Z');
  expect(JSON.stringify(snapshot)).toBe(source);
  expect(traces.presentTraceEvent(snapshot.events[1]!, 'en').title).toBe('Turn completed');
  expect(traces.presentTraceEvent(snapshot.events[1]!).title).toBe('本轮完成');
});

it('preserves user placeholders and every authored translation slot', () => {
  expect(sandboxText('en','向 {0} 发送消息，支持 Markdown...',['用户 {1} ${TOKEN}'])).toBe('Message 用户 {1} ${TOKEN}; Markdown is supported…');
  for(const [source, target] of Object.entries(sandboxEnglish)) {
    const slots=(value:string)=>[...value.matchAll(/\{(\d+)\}/gu)].map(match=>match[1]).sort();
    expect(slots(target)).toEqual(slots(source));
  }
});

it('uses ready.locale without remounting or replacing stored conversations and drafts', async () => {
  const file=new URL('../pages/index/SandboxChat.tsx',import.meta.url);
  const source=await readFile(file,'utf8');
  const ast=ts.createSourceFile(file.pathname,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const declaration=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='Sandbox') as ts.FunctionDeclaration;
  const returnNode=declaration.body!.statements.find(ts.isReturnStatement)!;
  const prefix=source.slice(declaration.getStart(ast),returnNode.getStart(ast)).replace('export default ','');
  const code=ts.transpileModule(prefix+'return {locale,handleInboundPayload,channels,messages,inputText,setInputText,atSuggestions};}',{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,module:ts.ModuleKind.None}}).outputText;
  let cursor=0; const slots:unknown[]=[];
  const original=playground.createDefaultPlaygroundState();
  const state={...original,sessions:original.sessions.map((item,index)=>index===0?{...item,name:'用户保留的会话'}:item)};
  const bindings={
    sandboxText, ...traces, ...playground, ...transport, ...chatIdentity, ...inboundSyntax, ...sandboxMedia,
    getSandboxApiBase:()=>'http://localhost',
    captureSandboxRequestContext:()=>({apiBase:'http://localhost',headers:{}}),
    loadPlaygroundState:()=>state,
    createWorkspaceDirectoryController,
    useSandboxHistory: () => ({ loading: false, error: null, hasMore: false, loadEarlier: async () => {}, refresh: async () => {} }),
    useState:(initial:any)=>{const index=cursor++;if(!(index in slots))slots[index]=typeof initial==='function'?initial():initial;return[slots[index],(next:any)=>{slots[index]=typeof next==='function'?next(slots[index]):next}];},
    useRef:(initial:any)=>{const index=cursor++;return slots[index]??(slots[index]={current:initial});},
    useMemo:(fn:()=>unknown)=>fn(),useCallback:(fn:unknown)=>fn,useEffect:()=>{},
    // ADR 0063 决策 2: header actions go to the Console shell; JSX is only described, never rendered here.
    React:{createElement:()=>null,Fragment:'fragment'},Button:'button',ListChecks:'icon',ExternalLink:'icon',MessageSquare:'icon',PanelRight:'icon',
    usePageChrome:()=>false,useMediaQuery:()=>false,DRAWER_LAYOUT_QUERY:'',
    cn:(...names:unknown[])=>names.filter(Boolean).join(' '),
  };
  const render=Function(...Object.keys(bindings),code+'; return Sandbox;')(...Object.values(bindings));
  const run=()=>{cursor=0;return render();}; let view=run();
  view.setInputText('未发送草稿'); view=run();
  // The existing socket owns an earlier callback; it must read the current locale ref.
  const inbound=view.handleInboundPayload;
  inbound({type:'ready',locale:'en',endpoint:'test',timestamp:1});view=run();
  expect(view.locale).toBe('en');expect(view.inputText).toBe('未发送草稿');expect(view.channels[0].name).toBe('用户保留的会话');
  expect(view.atSuggestions[0].name).toBe('Current user');
  inbound({type:'group',id:'new-room',content:'用户原文',timestamp:2});view=run();
  expect(view.channels.find((item:any)=>item.id==='new-room').name).toBe('Group scenario new-room');
  expect(view.messages.at(-1).content[0].data.text).toBe('用户原文');
  inbound({type:'ready',endpoint:'legacy',timestamp:3});view=run();expect(view.locale).toBe('zh-CN');
  expect(view.channels[0].name).toBe('用户保留的会话');expect(view.inputText).toBe('未发送草稿');
});

it('command palette stays keyboard-reachable, fills the composer without keeping mouse focus, and history loading keeps the empty-state height', async () => {
  const source = await readFile(new URL('../pages/index/SandboxChat.tsx', import.meta.url), 'utf8');
  const paletteStart = source.indexOf('className="sandbox-command-popover"');
  const paletteEnd = source.indexOf('<RichTextEditor', paletteStart);
  const palette = source.slice(paletteStart, paletteEnd);
  expect(palette).not.toMatch(/tabIndex=\{-1\}/u);
  expect(palette).toContain('onMouseDown={(event) => event.preventDefault()}');
  expect(palette).toContain('selectCommand(item)');
  expect(source).toContain('editorRef.current?.replaceCommandTrigger(item.text)');
  expect(palette).not.toContain('runPrompt(');
  expect(source).not.toContain('className="sandbox-quick-commands"');
  expect(source).not.toContain('className="sandbox-live-preview"');
  expect(source).toMatch(/channelMessages\.length === 0 && history\.loading \? \(\s*\/\/[^\n]*\n\s*<div className="agent-playground-empty" role="status">/u);
  expect(sandboxText('en', '正在加载会话记录…')).toBe('Loading conversation history…');
  expect(sandboxText('en', '可用指令')).toBe('Commands');
  expect(sandboxText('en', '未找到匹配的指令')).toBe('No matching commands');
});

it('quick-command prefill never overwrites a non-empty draft and keeps undo', async () => {
  // No DOM environment in this suite: assert the editor source contract instead.
  const source = await readFile(new URL('../pages/index/RichTextEditor.tsx', import.meta.url), 'utf8');
  const setText = source.slice(source.indexOf('const setText = (text: string) =>'), source.indexOf('// 聚焦编辑器'));
  expect(setText).not.toContain('textContent = text');
  expect(setText).not.toContain('innerHTML');
  expect(setText).toContain('draftIsEmpty');
  expect(setText).toContain("document.execCommand('insertText', false, insertion)");
  // Non-empty draft: caret insertion (selection collapsed to its end) or the start of the editor.
  expect(setText).toMatch(/range\.setStart\(current\.endContainer, current\.endOffset\)/u);
  expect(setText).toMatch(/range\.setStart\(editor, 0\)/u);
  // Fallback keeps state in sync.
  expect(setText).toContain("new Event('input', { bubbles: true })");
});
