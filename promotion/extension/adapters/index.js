/** 所有平台适配器，顺序就是发布台里的顺序。新增平台：在本目录加一个文件，再加到这里。 */
import bilibili from './bilibili.js';
import blog from './blog.js';
import cnblogs from './cnblogs.js';
import csdn from './csdn.js';
import juejin from './juejin.js';
import oschina from './oschina.js';
import segmentfault from './segmentfault.js';
import weixin from './weixin.js';
import zhihu from './zhihu.js';

export const ADAPTERS = [juejin, zhihu, csdn, segmentfault, oschina, bilibili, weixin, blog, cnblogs];

export function getAdapter(id) {
  return ADAPTERS.find((a) => a.id === id);
}
