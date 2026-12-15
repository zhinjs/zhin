import { describe, expect, it } from 'vitest'
import { resolveMediaSrc } from '../client/mediaSrc.js'

describe('resolveMediaSrc', () => {
  it('accepts audio data URLs with codecs MIME parameters (e.g. MediaRecorder webm/ogg opus)', () => {
    expect(resolveMediaSrc('data:audio/webm;codecs=opus;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibQ==', 'audio'))
      .toBe('data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibQ==')
    expect(resolveMediaSrc('data:audio/ogg;codecs=opus;base64,T2dnUwACAAAAAAAAAAA=', 'audio'))
      .toBe('data:audio/ogg;base64,T2dnUwACAAAAAAAAAAA=')
    expect(resolveMediaSrc('data:AUDIO/WEBM; codecs=opus;base64,QUJD', 'audio'))
      .toBe('data:audio/webm;base64,QUJD')
  })

  it('accepts base64:// declared MIME with codecs parameters', () => {
    expect(resolveMediaSrc('base64://audio/webm;codecs=opus;base64,QUJD', 'audio'))
      .toBe('data:audio/webm;base64,QUJD')
  })

  it('continues rejecting unsafe MIME types like image/svg+xml even with parameters', () => {
    expect(resolveMediaSrc('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'image')).toBeUndefined()
    expect(resolveMediaSrc('data:image/svg+xml;charset=utf-8;base64,PHN2Zz48L3N2Zz4=', 'image')).toBeUndefined()
    expect(resolveMediaSrc('data:text/html;charset=utf-8;base64,PHNjcmlwdD48L3NjcmlwdD4=', 'image')).toBeUndefined()
  })

  it('rejects audio MIME when kind is image', () => {
    expect(resolveMediaSrc('data:audio/webm;codecs=opus;base64,QUJD', 'image')).toBeUndefined()
  })
})
