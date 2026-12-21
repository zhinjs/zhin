import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    invalidUrl: "请提供有效的 HTTP/HTTPS 图片链接",
    requestFailed: "二维码识别服务请求失败",
    notFound: "未能识别二维码内容{detail}",
    result: "识别结果：{text}",
    failed: "二维码识别失败，请检查图片链接是否有效",
  },
  en: {
    invalidUrl: "Provide a valid HTTP or HTTPS image URL.",
    requestFailed: "The QR code service request failed.",
    notFound: "Could not read a QR code{detail}",
    result: "QR code content: {text}",
    failed: "Could not read the QR code. Check the image URL.",
  },
});
