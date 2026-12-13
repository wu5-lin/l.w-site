// 仅维护公开入口。网站只用域名，项目只用公开仓库路径。
export const directory = [
  ['AI 与语言', [
    ['ChatGPT','chatgpt.com','对话、写作与编程'],
    ['Kimi','www.kimi.com','长文阅读与问答'],
    ['Gemini','gemini.google.com','多模态助手'],
    ['豆包','www.doubao.com','对话与创作'],
    ['DeepL','www.deepl.com','翻译与润色'],
    ['Hugging Face','huggingface.co','模型、数据集与演示'],
    ['Ollama','ollama.com','在本机运行模型'],
    ['Google AI Studio','aistudio.google.com','模型试用与原型开发'],
  ]],
  ['开源项目', [
    ['Deskreen','github.com/pavlobu/deskreen','把其他设备用作扩展屏幕'],
    ['GridPlayer','github.com/vzhd1701/gridplayer','网格布局的多视频播放器'],
    ['Scrapling','github.com/D4Vinci/Scrapling','Python 网页数据提取框架'],
    ['OmniVoice Studio','github.com/debpalash/OmniVoice-Studio','语音合成工作台'],
  ]],
  ['设计与影音', [
    ['iLoveIMG','www.iloveimg.com','图片压缩与格式转换'],
    ['PicDoc','www.picdoc.cn','文字转图表'],
    ['搜元素','www.souyuansu.com','设计素材与插画'],
    ['OpenReel','openreel.video','在线视频编辑'],
    ['YouTube','www.youtube.com','视频与教程'],
    ['TuneIn','tunein.com','在线广播与播客'],
  ]],
  ['效率工具', [
    ['小众软件','www.appinn.com','软件推荐与使用技巧'],
    ['F-Droid','f-droid.org','开源安卓应用目录'],
    ['Hotkey Cheatsheet','hotkeycheatsheet.com','快捷键速查'],
    ['在线工具','www.lddgo.net','文本与文件处理'],
    ['Elysia Tools','elysiatools.com','在线实用工具集'],
    ['ToolNB','www.toolnb.com','格式转换与开发工具'],
  ]],
  ['阅读与开发', [
    ['古腾堡计划','www.gutenberg.org','公共领域电子书'],
    ['GitHub','github.com','开源代码与协作'],
    ['Gitee','gitee.com','代码托管与项目协作'],
    ['博客园','www.cnblogs.com','开发者技术文章'],
    ['牛客','www.nowcoder.com','编程练习与面试准备'],
    ['ArtPlayer','artplayer.org','网页视频播放器'],
  ]],
] as const;

export function publicUrl(host:string) {
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host) &&
      !/^github\.com\/[\w-]+\/[\w.-]+$/.test(host)) {
    throw Error('导航中只允许公开域名或 GitHub 仓库');
  }
  return 'https://' + host;
}
