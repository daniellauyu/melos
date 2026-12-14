---
id: post_01JZ8Y3K4M5N6P7Q8R9S0T1V3X
title: Markdown 图表、流程图、思维导图与数学公式渲染测试
slug: markdown-diagrams-and-math-showcase
aliases: []
description: 涵盖 Mermaid、Flowchart.js、PlantUML、Markmap、KaTeX 公式及错误兜底的综合渲染测试文档。
createdAt: "2026-12-14T14:00:00+08:00"
updatedAt: "2026-12-14T14:00:00+08:00"
publishedAt: "2026-12-14T14:00:00+08:00"
draft: false
categories:
  - 随笔
tags:
  - Melos
  - Markdown
---

本文用于验证 Melos 的 Markdown 图表、思维导图与数学公式按需渲染、统一交互视口（缩放、拖拽、全屏、源码切换与 SVG 下载）、日夜间主题联动及错误兜底能力。

## 1. Mermaid（流程图 + 时序图）

```mermaid
flowchart LR
    A[Markdown 原文] --> B{包含图表或公式?}
    B -- 否 --> C[纯文字页面 · 零额外脚本]
    B -- 是 --> D[按需加载对应渲染库]
    D --> E[统一交互视口展示]
```

```mermaid
sequenceDiagram
    participant U as 作者 / AI Agent
    participant M as Melos 服务端
    participant B as 浏览器
    U->>M: 写入 Markdown 文件
    M-->>B: 返回 HTML + 按需标记
    B->>B: 串行渲染图表并跟随主题重绘
```

## 2. Flowchart.js（Typora 风格流程图）

```flow
st=>start: 开始发布
op=>operation: 编写 Markdown 与图表
cond=>condition: 语法校验通过?
e=>end: 上线展示

st->op->cond
cond(yes)->e
cond(no)->op
```

## 3. PlantUML（离线前端渲染）

普通序列图（自动补全 `@startuml` / `@enduml`）：

```plantuml
actor 读者
participant "Melos SSR" as S
participant "本地 md-vendor" as V
读者 -> S: GET /archives/demo.html
S --> 读者: 返回正文 HTML
读者 -> V: 按需拉取 PlantUML 库
```

显式声明 `@startmindmap`（原样透传）：

```puml
@startmindmap
* Melos 图表体系
** Mermaid
** Flowchart.js
** PlantUML
** Markmap
** KaTeX
@endmindmap
```

## 4. Markmap 思维导图

```markmap
# Melos AI-Native 博客
## 存储与架构
- **纯 Markdown** + YAML Frontmatter
- 内存索引 + 原子写入
- 12 个可插拔模块
## AI 原生运营
- 全站自动埋点（零 PII）
- 开放 REST API / 独立 CLI / 原生 MCP
  - `--dry-run` 预演
  - `ETag` 乐观锁防覆盖
## 绘图与公式
- Mermaid / Flowchart.js / PlantUML
- Markmap / KaTeX
```

## 5. 数学公式（KaTeX）与金额防误判

行内公式：欧拉公式 $e^{i\pi} + 1 = 0$，以及含下划线与星号的公式 $a_1 * b_2 + c_{n-1} = \frac{1}{2}$。

普通金额不应被误判：今天买咖啡花了 $5 和 $10，总计 \$15，行内代码 `$x + y$` 也保持原样。

块级公式（`$$...$$`）：

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

代码块公式（`math`）：

```math
\mathbf{H}(p) = -\sum_{i=1}^{n} p_i \log_2 p_i
```

## 6. 错误语法兜底测试

以下 Mermaid 代码块故意包含非法语法，应自动回退显示原始代码块并在下方展示简洁错误提示，且不影响上方其他图表正常渲染：

```mermaid
graph TD
    A --> --> --> ???
```
