// Share the same topic aliases with the standalone digest and the homepage.
export const topicRules: [string, RegExp][] = [
  ['人工智能',/人工智能|人工智慧|大模型|生成式|\bAI\b|OpenAI|GPT[-\d]|Gemini|Claude|Anthropic|DeepSeek/i],
  ['芯片',/芯片|晶片|半导体|半導體|英伟达|輝達|台积电|台積電|\b(GPU|Nvidia|AMD|TSMC)\b/i],
  ['比特币',/比特[币幣]|\b(BTC|bitcoin)\b/i],
  ['以太坊',/以太坊|以太幣|\b(ETH|ethereum)\b/i],
  ['稳定币',/稳定币|穩定幣|\b(USDC|USDT|Tether|stablecoins?)\b/i],
  ['利率',/利率|降息|加息|美联储|聯準會|\bFed\b|interest rates?/i],
  ['黄金',/黄金|黃金|金价|金價|\bgold\b/i],
  ['汽车',/汽车|汽車|电动车|特斯拉|无人驾驶|自动驾驶|\bTesla\b/i],
  ['网络安全',/漏洞|黑客|資安|网络安全|数据泄露|勒索软件|cybersecurity/i],
  ['机器人',/机器人|機器人|robotics?/i],
  ['手机',/手机|手機|iPhone|Android|智能机/i],
];
