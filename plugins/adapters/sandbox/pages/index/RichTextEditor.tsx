import type { ConsoleLocale } from '@zhin.js/client';
import { sandboxText } from './messages.js';
import { useRef, useEffect, forwardRef, useImperativeHandle } from 'react'
import {
    sandboxInboundFaceSegment,
    sandboxInboundMediaSegment,
    sandboxInboundMentionSegment,
    type SandboxInboundSegment,
    type SandboxMediaKind,
} from '../../src/inbound-syntax.js'
import { filesOfTransfer } from './sandboxMedia.js'

export interface MessageSegment {
    type: 'text' | 'mention' | 'at' | 'face' | 'image' | 'video' | 'audio' | 'record' | 'file'
    data: Record<string, any>
}

export interface RichTextEditorProps {
    locale?: ConsoleLocale
    placeholder?: string
    commandPrefix?: string
    onSend?: (text: string, segments: MessageSegment[]) => void
    onChange?: (text: string, segments: MessageSegment[]) => void
    onAtTrigger?: (show: boolean, searchQuery: string, position?: { top: number; left: number }) => void
    onCommandTrigger?: (show: boolean, query: string) => void
    onCommandKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => boolean
    /** Files pasted or dropped into the composer (ADR 0064 D13: uploaded, then inserted as hosted links). */
    onFiles?: (files: File[]) => void
    /** Shows the box but takes no input (the identity may not send). */
    disabled?: boolean
    minHeight?: string
    maxHeight?: string
}

export interface RichTextEditorRef {
    focus: () => void
    clear: () => void
    /** Quick-command prefill: fills an empty draft, otherwise inserts at the caret without deleting the draft; never sends. */
    setText: (text: string) => void
    replaceCommandTrigger: (commandText: string) => void
    insertFace: (faceId: number) => void
    insertImage: (url: string) => void
    insertVideo: (url: string) => void
    insertAudio: (url: string) => void
    /** An uploaded file's segment (`sandboxUploadedSegment`); `previewUrl` is a local blob for the thumbnail. */
    insertUploaded: (segment: SandboxInboundSegment, previewUrl?: string) => void
    insertAt: (name: string, id?: string) => void
    replaceAtTrigger: (name: string, id?: string) => void
    getContent: () => { text: string; segments: MessageSegment[] }
}

const RichTextEditor = forwardRef<RichTextEditorRef, RichTextEditorProps>(
    ({
        locale = 'zh-CN',
        placeholder = sandboxText(locale, "输入消息..."),
        commandPrefix,
        onSend,
        onChange,
        onAtTrigger,
        onCommandTrigger,
        onCommandKeyDown,
        onFiles,
        disabled = false,
        minHeight = '44px',
        maxHeight = '200px',
    }, ref) => {
        const editorRef = useRef<HTMLDivElement>(null)
        const atTriggerTextRef = useRef<Text | null>(null)
        const isComposingRef = useRef(false)

        // 解析编辑器内容为文本和消息段
        const parseEditorContent = (): { text: string; segments: MessageSegment[] } => {
            if (!editorRef.current) return { text: '', segments: [] }

            let text = ''
            const segments: MessageSegment[] = []

            const appendText = (value: string) => {
                if (!value) return
                text += value
                const previous = segments.at(-1)
                if (previous?.type === 'text') {
                    previous.data.text = String(previous.data.text ?? '') + value
                } else {
                    segments.push({ type: 'text', data: { text: value } })
                }
            }

            const visit = (node: Node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                    const textContent = (node.textContent || '').replace(/\u200B/gu, '')
                    appendText(textContent)
                } else if (node.nodeType === Node.ELEMENT_NODE) {
                    const el = node as HTMLElement

                    if (el.classList.contains('editor-uploaded')) {
                        // Built by the same function as typed and button-inserted media (D13.3).
                        const kind = (el.dataset.kind ?? 'file') as SandboxMediaKind
                        const url = el.dataset.url ?? ''
                        const size = Number(el.dataset.size)
                        text += `[${kind}:${url}]`
                        segments.push(sandboxInboundMediaSegment(kind, url, {
                            ...(el.dataset.mime ? { mime_type: el.dataset.mime } : {}),
                            ...(Number.isSafeInteger(size) ? { size } : {}),
                            ...(el.dataset.name ? { file_name: el.dataset.name } : {}),
                        }) as MessageSegment)
                    } else if (el.classList.contains('editor-face')) {
                        const faceId = el.dataset.id
                        text += `[face:${faceId}]`
                        segments.push(sandboxInboundFaceSegment(faceId ?? '') as MessageSegment)
                    } else if (el.classList.contains('editor-image')) {
                        const imageUrl = el.dataset.url
                        text += `[image:${imageUrl}]`
                        segments.push(sandboxInboundMediaSegment('image', imageUrl ?? '') as MessageSegment)
                    } else if (el.classList.contains('editor-video')) {
                        const u = el.dataset.url || ''
                        text += `[video:${u}]`
                        segments.push(sandboxInboundMediaSegment('video', u) as MessageSegment)
                    } else if (el.classList.contains('editor-audio')) {
                        const u = el.dataset.url || ''
                        text += `[audio:${u}]`
                        segments.push(sandboxInboundMediaSegment('audio', u) as MessageSegment)
                    } else if (el.classList.contains('editor-at')) {
                        const name = el.dataset.name
                        const id = el.dataset.id
                        text += `[@${name}]`
                        segments.push(sandboxInboundMentionSegment(name ?? '', id) as MessageSegment)
                    } else if (el.dataset.mdWrap) {
                        const inner = (el.textContent || '').replace(/\u200B/gu, '')
                        if (inner) appendText(`${el.dataset.mdWrap}${inner}${el.dataset.mdWrap}`)
                    } else if (el.dataset.mdPrefix) {
                        const inner = (el.textContent || '').replace(/\u200B/gu, '')
                        appendText(`${el.dataset.mdPrefix}${inner}`)
                    } else if (el.tagName === 'BR') {
                        appendText('\n')
                    } else {
                        const isBlock = el.tagName === 'DIV' || el.tagName === 'P'
                        if (isBlock && text && !text.endsWith('\n')) appendText('\n')
                        Array.from(el.childNodes).forEach(visit)
                    }
                }
            }

            Array.from(editorRef.current.childNodes).forEach(visit)

            return { text, segments }
        }

        // 插入表情
        const insertFace = (faceId: number) => {
            if (!editorRef.current) return

            const img = document.createElement('img')
            img.src = `https://face.viki.moe/apng/${faceId}.png`
            img.alt = `[face:${faceId}]`
            img.dataset.type = 'face'
            img.dataset.id = String(faceId)
            img.className = 'editor-face'

            insertNodeAtCursor(img)
            handleChange()
        }

        // 插入图片
        const insertImage = (url: string) => {
            if (!editorRef.current || !url.trim()) return

            const img = document.createElement('img')
            img.src = url.trim()
            img.alt = `[image:${url.trim()}]`
            img.dataset.type = 'image'
            img.dataset.url = url.trim()
            img.className = 'editor-image'

            insertNodeAtCursor(img)
            handleChange()
        }

        const insertVideo = (url: string) => {
            if (!editorRef.current || !url.trim()) return
            const u = url.trim()
            const span = document.createElement('span')
            span.className = 'editor-video'
            span.dataset.url = u
            span.contentEditable = 'false'
            span.textContent = sandboxText(locale, "📹 视频")
            insertNodeAtCursor(span)
            handleChange()
        }

        const insertAudio = (url: string) => {
            if (!editorRef.current || !url.trim()) return
            const u = url.trim()
            const span = document.createElement('span')
            span.className = 'editor-audio'
            span.dataset.url = u
            span.contentEditable = 'false'
            span.textContent = sandboxText(locale, "🎵 音频")
            insertNodeAtCursor(span)
            handleChange()
        }

        // 插入已上传的文件（托管地址）
        const insertUploaded = (segment: SandboxInboundSegment, previewUrl?: string) => {
            if (!editorRef.current) return
            const kind = segment.type as SandboxMediaKind
            const media = (segment.data.media ?? {}) as { value?: unknown; mime_type?: unknown; size?: unknown; file_name?: unknown }
            if (typeof media.value !== 'string' || !media.value) return
            const name = typeof media.file_name === 'string' ? media.file_name : typeof segment.data.name === 'string' ? segment.data.name : ''
            const node = kind === 'image' && previewUrl ? document.createElement('img') : document.createElement('span')
            node.className = `editor-uploaded editor-uploaded-${kind}`
            node.dataset.kind = kind
            node.dataset.url = media.value
            if (typeof media.mime_type === 'string') node.dataset.mime = media.mime_type
            if (typeof media.size === 'number') node.dataset.size = String(media.size)
            if (name) node.dataset.name = name
            node.contentEditable = 'false'
            if (node instanceof HTMLImageElement) {
                node.src = previewUrl!
                node.alt = name || sandboxText(locale, "图片")
            } else {
                const label = kind === 'audio' ? sandboxText(locale, "🎵 音频") : kind === 'video' ? sandboxText(locale, "📹 视频") : kind === 'image' ? sandboxText(locale, "图片") : sandboxText(locale, "文件")
                node.textContent = name ? `${label} ${name}` : label
            }
            insertNodeAtCursor(node)
            handleChange()
        }

        // 插入 @ 提及
        const insertAt = (name: string, id?: string) => {
            if (!editorRef.current || !name.trim()) return

            // 创建 @ 标签容器
            const atBox = document.createElement('span')
            atBox.dataset.type = 'at'
            atBox.dataset.name = name
            if (id) atBox.dataset.id = id
            atBox.className = 'editor-at'
            atBox.contentEditable = 'false' // 不可编辑
            
            // 创建 @ 符号
            const atSymbol = document.createElement('span')
            atSymbol.textContent = '@'
            atSymbol.className = 'editor-at-symbol'
            
            // 创建名称
            const nameText = document.createElement('span')
            nameText.textContent = name
            nameText.className = 'editor-at-name'
            
            atBox.appendChild(atSymbol)
            atBox.appendChild(nameText)

            insertNodeAtCursor(atBox)
            handleChange()
        }

        // 在光标位置插入节点
        const insertNodeAtCursor = (node: Node) => {
            if (!editorRef.current) return

            // 先聚焦编辑器
            editorRef.current.focus()
            const selection = window.getSelection()
            if (selection && selection.rangeCount > 0) {
                const range = selection.getRangeAt(0)

                // 检查光标是否在编辑器内部
                const isInsideEditor = editorRef.current.contains(range.commonAncestorContainer)

                if (isInsideEditor) {
                    // 光标在编辑器内，插入到光标位置
                    range.deleteContents()
                    range.insertNode(node)
                    range.collapse(false)
                    selection.removeAllRanges()
                    selection.addRange(range)
                } else {
                    // 光标不在编辑器内，追加到末尾
                    editorRef.current.appendChild(node)

                    // 移动光标到新插入的节点后面
                    const newRange = document.createRange()
                    newRange.setStartAfter(node)
                    newRange.collapse(true)
                    selection.removeAllRanges()
                    selection.addRange(newRange)
                }
            } else {
                // 没有选区，直接追加到末尾
                editorRef.current.appendChild(node)

                // 创建新选区并移动光标到末尾
                const selection = window.getSelection()
                if (selection) {
                    const newRange = document.createRange()
                    newRange.setStartAfter(node)
                    newRange.collapse(true)
                    selection.removeAllRanges()
                    selection.addRange(newRange)
                }
            }

        }

        // 清空编辑器
        const clear = () => {
            if (editorRef.current) {
                editorRef.current.innerHTML = ''
                handleChange()
            }
        }

        // Quick-command prefill (#1250). An empty composer gets the command; a non-empty draft
        // (text, images, faces, mentions) is never overwritten: the command is inserted at the
        // caret, or at the start when the caret is outside the editor. `insertText` keeps the
        // browser undo stack; the Range fallback dispatches `input` so state stays in sync.
        const setText = (text: string) => {
            const editor = editorRef.current
            if (!editor) return
            const draftIsEmpty = (editor.textContent ?? '').trim() === ''
                && editor.querySelector('img, [data-type], [data-url], [contenteditable="false"]') === null
            const selection = window.getSelection()
            const caretInEditor = !!selection && selection.rangeCount > 0
                && editor.contains(selection.getRangeAt(0).commonAncestorContainer)
            editor.focus()
            if (!selection) return
            const range = document.createRange()
            let insertion = text
            if (draftIsEmpty) {
                // Only whitespace / <br> placeholders: replace them with the command.
                range.selectNodeContents(editor)
            } else if (caretInEditor) {
                // Collapse a selection to its end so no selected draft content is replaced.
                const current = selection.getRangeAt(0)
                range.setStart(current.endContainer, current.endOffset)
                range.collapse(true)
            } else {
                range.setStart(editor, 0)
                range.collapse(true)
                insertion = `${text} `
            }
            selection.removeAllRanges()
            selection.addRange(range)
            // execCommand is deprecated but remains the only undo-preserving insertion API for contentEditable.
            const inserted = typeof document.execCommand === 'function' && document.execCommand('insertText', false, insertion)
            if (!inserted) {
                const node = document.createTextNode(insertion)
                range.deleteContents()
                range.insertNode(node)
                range.setStartAfter(node)
                range.collapse(true)
                selection.removeAllRanges()
                selection.addRange(range)
                editor.dispatchEvent(new Event('input', { bubbles: true }))
            }
            handleChange()
        }

        // 聚焦编辑器
        const focus = () => {
            editorRef.current?.focus()
        }

        // 将输入框内容替换为选中的指令 + 空格，并将光标置于末尾并聚焦
        const replaceCommandTrigger = (commandText: string) => {
            const editor = editorRef.current
            if (!editor) return
            const nextText = `${commandText.trimEnd()} `
            editor.textContent = nextText
            editor.focus()
            const selection = window.getSelection()
            if (selection && editor.firstChild) {
                const range = document.createRange()
                range.setStart(editor.firstChild, nextText.length)
                range.collapse(true)
                selection.removeAllRanges()
                selection.addRange(range)
            }
            handleChange()
        }

        // 检查当前文本节点是否位于行首
        const isAtLineStart = (textNode: Text): boolean => {
            const editor = editorRef.current
            if (!editor) return false
            let current: Node | null = textNode
            while (current && current !== editor) {
                let prev = current.previousSibling
                while (prev) {
                    if (prev.nodeType === Node.ELEMENT_NODE && (prev as HTMLElement).tagName === 'BR') return true
                    if (prev.nodeType === Node.TEXT_NODE) {
                        const cleaned = (prev.textContent || '').replace(/\u200B/gu, '')
                        if (cleaned.length > 0) return false
                    } else {
                        return false
                    }
                    prev = prev.previousSibling
                }
                const parent: Node | null = current.parentNode
                if (!parent || parent === editor) return true
                if (parent.nodeType === Node.ELEMENT_NODE) {
                    const tag = (parent as HTMLElement).tagName
                    if (tag === 'DIV' || tag === 'P') return true
                }
                current = parent
            }
            return true
        }

        // 行内即时渲染 Markdown（Typora / Notion 风格）
        const applyInlineMarkdown = () => {
            const editor = editorRef.current
            if (!editor || isComposingRef.current) return
            const selection = window.getSelection()
            if (!selection || selection.rangeCount === 0) return
            const range = selection.getRangeAt(0)
            if (!range.collapsed || !editor.contains(range.startContainer)) return
            if (range.startContainer.nodeType !== Node.TEXT_NODE) return

            const textNode = range.startContainer as Text
            const formattedAncestor = textNode.parentElement?.closest('[data-md-wrap], [data-md-prefix]')
            if (formattedAncestor && editor.contains(formattedAncestor)) return

            const fullText = textNode.textContent || ''
            const offset = range.startOffset
            const before = fullText.slice(0, offset)
            const after = fullText.slice(offset)

            // 1. 行首块级前缀：# / ## / ### / >
            const beforeClean = before.replace(/^\u200B+/u, '')
            if (isAtLineStart(textNode)) {
                const headingMatch = /^(#{1,3}) $/u.exec(beforeClean)
                const quoteMatch = /^> $/u.exec(beforeClean)
                if (headingMatch || quoteMatch) {
                    const prefix = headingMatch ? `${headingMatch[1]} ` : '> '
                    const span = document.createElement('span')
                    span.className = headingMatch ? 'editor-md-heading' : 'editor-md-quote'
                    span.dataset.mdPrefix = prefix
                    const innerNode = document.createTextNode(after ? after : '\u200B')
                    span.appendChild(innerNode)
                    const parent = textNode.parentNode
                    if (!parent) return
                    parent.replaceChild(span, textNode)
                    const nextRange = document.createRange()
                    nextRange.setStart(innerNode, after ? 0 : 1)
                    nextRange.collapse(true)
                    selection.removeAllRanges()
                    selection.addRange(nextRange)
                    return
                }
            }

            // 2. 行内包裹标记：**bold** / ~~strike~~ / `code` / *italic*
            type InlineRule = {
                readonly tag: 'strong' | 'del' | 'code' | 'em'
                readonly className: string
                readonly wrap: string
                readonly match: (input: string) => { start: number; inner: string } | null
            }
            const rules: readonly InlineRule[] = [
                {
                    tag: 'strong',
                    className: 'editor-md-bold',
                    wrap: '**',
                    match: (input) => {
                        const m = /(\*\*([^*\n]+)\*\*)$/u.exec(input)
                        return m && m[2] ? { start: input.length - m[1]!.length, inner: m[2] } : null
                    },
                },
                {
                    tag: 'del',
                    className: 'editor-md-strike',
                    wrap: '~~',
                    match: (input) => {
                        const m = /(~~([^~\n]+)~~)$/u.exec(input)
                        return m && m[2] ? { start: input.length - m[1]!.length, inner: m[2] } : null
                    },
                },
                {
                    tag: 'code',
                    className: 'editor-md-code',
                    wrap: '`',
                    match: (input) => {
                        const m = /(`([^`\n]+)`)$/u.exec(input)
                        return m && m[2] ? { start: input.length - m[1]!.length, inner: m[2] } : null
                    },
                },
                {
                    tag: 'em',
                    className: 'editor-md-italic',
                    wrap: '*',
                    match: (input) => {
                        const m = /(?:^|[^*])(\*([^*\n]+)\*)$/u.exec(input)
                        return m && m[1] && m[2] ? { start: input.length - m[1].length, inner: m[2] } : null
                    },
                },
            ]

            for (const rule of rules) {
                const hit = rule.match(before)
                if (!hit) continue
                const parent = textNode.parentNode
                if (!parent) return
                const prefixText = before.slice(0, hit.start)
                const el = document.createElement(rule.tag)
                el.className = rule.className
                el.dataset.mdWrap = rule.wrap
                el.textContent = hit.inner
                const trailingNode = document.createTextNode(`\u200B${after}`)
                if (prefixText) {
                    textNode.textContent = prefixText
                    parent.insertBefore(el, textNode.nextSibling)
                    parent.insertBefore(trailingNode, el.nextSibling)
                } else {
                    parent.replaceChild(el, textNode)
                    parent.insertBefore(trailingNode, el.nextSibling)
                }
                const nextRange = document.createRange()
                nextRange.setStart(trailingNode, 1)
                nextRange.collapse(true)
                selection.removeAllRanges()
                selection.addRange(nextRange)
                return
            }
        }

        // 获取内容
        const getContent = () => {
            return parseEditorContent()
        }

        // 检测 @ 输入
        const checkAtTrigger = () => {
            if (!editorRef.current || !onAtTrigger) return

            const selection = window.getSelection()
            if (!selection || selection.rangeCount === 0) {
                onAtTrigger(false, '')
                atTriggerTextRef.current = null
                return
            }

            const range = selection.getRangeAt(0)
            
            // 检查光标是否在编辑器内
            if (!editorRef.current.contains(range.commonAncestorContainer)) {
                onAtTrigger(false, '')
                atTriggerTextRef.current = null
                return
            }

            // 获取光标前的文本节点
            const node = range.startContainer
            if (node.nodeType !== Node.TEXT_NODE) {
                onAtTrigger(false, '')
                atTriggerTextRef.current = null
                return
            }

            const textNode = node as Text
            const textBeforeCursor = textNode.textContent?.substring(0, range.startOffset) || ''
            
            // 查找最近的 @ 符号位置
            const atIndex = textBeforeCursor.lastIndexOf('@')
            
            // 检查是否找到 @ 且后面没有空格（表示仍在输入 @提及）
            if (atIndex !== -1) {
                const textAfterAt = textBeforeCursor.substring(atIndex + 1)
                
                // 如果 @ 后面有空格，则不触发
                if (textAfterAt.includes(' ') || textAfterAt.includes('\n')) {
                    onAtTrigger(false, '')
                    atTriggerTextRef.current = null
                    return
                }
                
                atTriggerTextRef.current = textNode
                
                // 计算 @ 位置
                const tempRange = document.createRange()
                tempRange.setStart(textNode, atIndex)
                tempRange.setEnd(textNode, atIndex + 1)
                const rect = tempRange.getBoundingClientRect()
                const editorRect = editorRef.current.getBoundingClientRect()
                
                // 传递搜索查询（@ 后面的文本）
                onAtTrigger(true, textAfterAt, {
                    top: rect.bottom - editorRect.top,
                    left: rect.left - editorRect.left
                })
            } else {
                onAtTrigger(false, '')
                atTriggerTextRef.current = null
            }
        }

        // 检测指令前缀触发
        const checkCommandTrigger = (plainText: string) => {
            if (!editorRef.current || !onCommandTrigger) return
            const effectivePrefix = commandPrefix && commandPrefix.length > 0 ? commandPrefix : '/'
            if (plainText.startsWith(effectivePrefix) && !/[\s\n]/u.test(plainText)) {
                onCommandTrigger(true, plainText.slice(effectivePrefix.length))
            } else {
                onCommandTrigger(false, '')
            }
        }

        // 处理内容变化
        const handleChange = () => {
            checkAtTrigger()
            const { text, segments } = parseEditorContent()
            checkCommandTrigger(text)
            if (onChange) {
                onChange(text, segments)
            }
        }

        // 处理输入事件（非组合输入时应用行内 Markdown 渲染）
        const handleInput = () => {
            if (!isComposingRef.current) {
                applyInlineMarkdown()
            }
            handleChange()
        }

        const handleCompositionStart = () => {
            isComposingRef.current = true
        }

        const handleCompositionEnd = () => {
            isComposingRef.current = false
            applyInlineMarkdown()
            handleChange()
        }

        // 删除触发的 @ 符号和搜索文本并插入用户
        const replaceAtTrigger = (name: string, id?: string) => {
            if (!atTriggerTextRef.current) return

            const textNode = atTriggerTextRef.current
            const text = textNode.textContent || ''
            const atIndex = text.lastIndexOf('@')
            
            if (atIndex !== -1) {
                // 找到 @ 后面的内容（搜索文本）
                const textAfter = text.substring(atIndex + 1)
                const endIndex = atIndex + 1 + textAfter.split(/[\s\n]/)[0].length
                
                // 删除 @ 符号和搜索文本
                const beforeAt = text.substring(0, atIndex)
                const afterSearch = text.substring(endIndex)
                textNode.textContent = beforeAt + afterSearch
                
                // 移动光标到删除位置
                const selection = window.getSelection()
                if (selection) {
                    const range = document.createRange()
                    range.setStart(textNode, atIndex)
                    range.collapse(true)
                    selection.removeAllRanges()
                    selection.addRange(range)
                }
            }
            
            atTriggerTextRef.current = null
            insertAt(name, id)
        }

        // 处理粘贴事件
        const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
            e.preventDefault()
            if (disabled) return
            const clipboardData = e.clipboardData

            // 文件（图片、语音、任意文件）交给页面上传，再插入托管地址（ADR 0064 D13.4）
            const pastedFiles = onFiles ? filesOfTransfer(clipboardData) : []
            if (pastedFiles.length) {
                onFiles!(pastedFiles)
                return
            }

            // 优先处理图片粘贴
            const items = Array.from(clipboardData.items)
            const imageItem = items.find((item) => item.type.startsWith('image/'))
            if (imageItem) {
                const file = imageItem.getAsFile()
                if (file) {
                    const reader = new FileReader()
                    reader.onload = () => {
                        if (typeof reader.result === 'string') {
                            insertImage(reader.result)
                        }
                    }
                    reader.readAsDataURL(file)
                }
                return
            }

            // 纯文本粘贴（去除富文本格式）
            const text = clipboardData.getData('text/plain')
            if (text) {
                document.execCommand('insertText', false, text)
                handleChange()
            }
        }

        // 拖放文件
        const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
            if (disabled) {
                // Otherwise the browser opens the dropped file and leaves the Console.
                e.preventDefault()
                e.dataTransfer.dropEffect = 'none'
                return
            }
            if (!onFiles || !Array.from(e.dataTransfer.types ?? []).includes('Files')) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
        }
        const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
            if (disabled) { e.preventDefault(); return }
            const dropped = onFiles ? filesOfTransfer(e.dataTransfer) : []
            if (!dropped.length) return
            e.preventDefault()
            onFiles!(dropped)
        }

        // 处理键盘事件
        const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
            if (disabled) return
            if (e.nativeEvent.isComposing || isComposingRef.current) return
            if (onCommandKeyDown?.(e)) {
                e.preventDefault()
                return
            }
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (onSend) {
                    const { text, segments } = parseEditorContent()
                    onSend(text, segments)
                }
            }
        }

        // 暴露方法给父组件
        useImperativeHandle(ref, () => ({
            focus,
            clear,
            setText,
            replaceCommandTrigger,
            insertFace,
            insertImage,
            insertVideo,
            insertAudio,
            insertUploaded,
            insertAt,
            replaceAtTrigger,
            getContent
        }))

        return (
            <div
                ref={editorRef}
                contentEditable={!disabled}
                aria-disabled={disabled || undefined}
                role="textbox"
                aria-label={placeholder}
                aria-multiline="true"
                suppressContentEditableWarning
                onInput={handleInput}
                onCompositionStart={handleCompositionStart}
                onCompositionEnd={handleCompositionEnd}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
                data-placeholder={placeholder}
                className="rich-text-editor"
                style={{ width: '100%', minHeight, maxHeight }}
            />
        )
    }
)

RichTextEditor.displayName = 'RichTextEditor'

export default RichTextEditor
