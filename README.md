# AI Factory Calculator

Tokenomics 的 AI Factory 经济测算应用。

## 在线使用

[打开 GitHub Pages 版本](https://yongchangliu98.github.io/tokenomics-calculator/)

在线版本带有轻量级前端密码门禁。每次改动合并到 `main` 后，GitHub Actions 会使用仓库 Secret 中保存的密码哈希自动构建并发布。模型目录和过去 30 天加权价格由浏览器直接读取 OpenRouter，无需服务器或 API 密钥。

> 密码门禁用于阻止随手访问，不等同于服务端身份认证；源码和静态资源仍然公开。

页面顶部可以切换两种收入模式：

- **LLM**：按输入、输出 Token 计费，读取 OpenRouter 实时价格
- **视频生成**：按验收通过的视频计费，内置 MiniMax H3 的 SGLang 与 Sol-Engine 场景

它把模型价格、推理性能、GPU 数量、利用率和基础设施成本组合起来，计算：

- 月度与年度收入
- GPU 小时收入和利润
- 月度与年度毛利润
- 毛利率
- 盈亏平衡利用率
- 硬件投资回收周期

视频模式另外计算系统每小时视频产能、验收视频数量、会计单条成本、现金贡献，以及基于初始 CapEx 的现金回本周期。默认参数来自 `MiniMax H3 Video Generation Tokenomics` 场景：8×NVIDIA B300、768p/5s、$0.40/条、SGLang 19.04 秒/条、Sol-Engine 6.883 秒/条。

## 数据来源

- 模型目录与公开单价：OpenRouter Models API
- 过去 30 天加权价格：OpenRouter Effective Pricing
- 推理吞吐与成本：用户输入的实测或经营假设
- 视频生成场景：MiniMax H3 Video Generation Tokenomics
- 视频推理加速参考：[NVIDIA Sol-H3 benchmark](https://nvlabs.github.io/Sana/Sol-Engine/H3/)

无法取得实时市场价格时，可以切换到手动售价模式。

## 本地运行

需要 Node.js `>=22.13.0`。

在 Finder 中打开本目录，双击 `start-local.command`。首次启动会自动安装本地依赖，准备完成后浏览器会自动打开：

<http://localhost:4173>

关闭启动脚本的终端窗口即可停止服务。`node_modules`、构建结果和运行日志均已被 Git 忽略，不会提交到仓库。

也可以在终端手动启动：

```bash
npm install
npm run dev -- --hostname 127.0.0.1 --port 4173
```

## 验证

```bash
npm test
npm run lint
```

## 目录

- `app/`：静态页面与实时价格读取逻辑
- `docs/`：AI-friendly 的计算场景、公式和验收口径
- `tests/`：静态构建测试
