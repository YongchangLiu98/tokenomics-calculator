# AI Factory Calculator

Tokenomics 的 AI Factory 经济测算应用。

它把实时模型价格、推理吞吐、GPU 数量、利用率和基础设施成本组合起来，计算：

- 月度与年度收入
- GPU 小时收入和利润
- 月度与年度毛利润
- 毛利率
- 盈亏平衡利用率
- 硬件投资回收周期

## 数据来源

- 模型目录与公开单价：OpenRouter Models API
- 过去 30 天加权价格：OpenRouter Effective Pricing
- 推理吞吐与成本：用户输入的实测或经营假设

无法取得实时市场价格时，可以切换到手动售价模式。

## 本地运行

需要 Node.js `>=22.13.0`。

```bash
npm install
npm run dev
```

## 验证

```bash
npm test
npm run lint
```

## 目录

- `app/`：页面和 OpenRouter API
- `tests/`：构建后服务端渲染测试
- `.openai/hosting.json`：Sites 托管配置
- `worker/`、`build/`：Cloudflare Worker 与构建集成
