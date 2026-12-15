# 转盘项目文件功能与接口规格 v1

项目列表的「导出项目」下载已保存的项目。「导入项目」先校验文件和显示项目摘要，再创建一份独立的自建项目。导入保留名称和项目内部 ID，生成新的项目 ID。重复导入会创建多份项目。保存成功后打开编辑器。

## 文本格式

- UTF-8 JSON 文件，建议扩展名为 `.turn-project.json`，兼容 `.json`。导出采用两空格缩进和末尾换行。支持 UTF-8 BOM、LF 和 CRLF。大小上限为 2 MiB，按 UTF-8 字节计。
- 顶层仅含 `format`、`version`、`project`。固定值分别为 `"turn-a-story-project"` 和整数 `1`。未来版本须由明确的版本迁移处理。
- 遵循原生 JSON 语法和同名键最后出现的值。未知对象字段报告字段路径。字典允许自定义名称，保留字和类型错误会被拒绝。顺序由数组表示，所有引用均使用 ID。
- 文件定义可重新开局的项目。账户、API Key、全局预设库、游玩记录、设备偏好和云存档通过各自入口管理。

## 字段目录

相同类型及约束的字段合列。除表中明确标为必填的字段外均可省略。没有缺省值的字段在模型中保持缺省，使用现有项目运行语义。

| 路径或对象 | 字段 | 类型与语义 |
|---|---|---|
| `project` | `id` | 源项目 ID，导入时重新分配 |
| | `name`, `mode`, `wheels`, `texts` | 必填。非空名称、玩法枚举 `fill/story/setting`、至少一个转盘、文本栏数组（可为空） |
| | `premise`, `background` | 字符串，缺省为空 |
| | `settings.undo` | 布尔值，手写文件缺省为 `false`，导出采用实际生效值 |
| | `stageBackgrounds`, `factionLimits` | 名称到背景字符串、名称到 1–50 整数容量的字典 |
| | `promptChoices`, `promptSnapshot` | 提示词路径到选择的字典、项目提示词快照 |
| 转盘 | `id`, `title`, `options` | 必填。转盘 ID、非空标题、2–50 个选项 |
| | `rules` | 抽取限制数组，缺省为空 |
| | `live`, `shortLabel`, `identityReveal`, `reveal` | 布尔值。实时选项、简称、身份揭晓；`reveal` 兼容已有项目 |
| | `stage`, `theme`, `field`, `fieldLabel`, `event`, `part`, `group`, `castFaction`, `alias` | 字符串。阶段、主题、记录字段与标签、事件、叙事用途、互斥组、阵营、招募称呼 |
| | `actor`, `revealFrom`, `recruitTargets` | 前置角色转盘 ID、身份来源转盘 ID、招募目标转盘 ID 数组。单个可选引用可以写空字符串 |
| | `recruitWeight`, `year`, `artColors`, `link` | 招募倍数（至少 1）、兼容年序（整数）、盘面颜色数组、已有项目的角色标记 |
| | `revealPools`, `revealRelations` | 候选组名称到姓名数组；结果名称到关系对象，关系对象包含可选的 `池`（候选组名称数组）、`范围`、`渊源`（字符串） |
| | `promptChoice`, `extraFields` | 实时盘提示词选择、已知 AI 资料字段名数组 |
| 选项 | `id`, `label`, `weight` | 必填。盘内唯一 ID、非空标签、100–8000 的万分比整数。同一盘合计 10000 |
| | `color`, `shortLabel` | 颜色字符串（十六进制）、简称字符串 |
| 规则 | `when`, `reject` | 必填且非空。条件为 `{wheel, option}`，指向严格前序盘及其选项；排除列表引用本盘选项，至少保留一项 |
| 文本栏 | `id`, `kind` | 必填。功能枚举为 `fixed`、`fill`、`wheelResult`、`continue`、`wheelText`、`recap`、`explain`、`summary`、`brief`、`article.short`、`article.standard`、`article.full` |
| 仅展示转盘结果 | `kind: "wheelResult"`, `main` | `main` 至少包含一个有效转盘 ID。按绑定顺序展示结果。省略 `secondary`、`gate`、`polish`、`promptChoice` 和 `polishPrompt`。 |
| | `title`, `stage` | 名称与所属阶段 |
| | `text`, `parts`, `main`, `secondary` | 固定段落需非空 `text`；填空需非空 `parts`；转盘补写需至少一个 `main` 转盘 ID，`secondary` 为次绑定 |
| | `gate`, `scope`, `polish` | 正文出现位置（转盘 ID）、梳理范围（`all/stage`）、是否润色（布尔值） |
| | `promptChoice`, `polishPrompt`, `extraFields` | 正文与润色提示词选择、已知 AI 资料字段名数组 |
| 片段 | `text` 或 `id`, `hint`, `wheel` | 字面片段须有 `text`；槽位须有 ID、提示文字及绑定转盘 ID |
| 槽位 | `reference`, `kind`, `legacyWheel` | 复用早期结果（布尔值）、兼容槽位类别、历史结果迁移所用转盘 ID |
| 提示词选择 | `own`, `preset` | 自定义文案或命名预设 ID，至多设置其中一项。空对象使用默认来源 |
| `promptSnapshot.defaults` | 各提示词路径对应 `prompt`, `limit` | 默认文案可为空，字数上限为 1–10000 的整数，只适用于带上限的路径 |
| `promptSnapshot.presets` | 各预设 ID 对应 `path`, `name`, `prompt` | 命名预设的完整定义，选择它的功能路径必须与预设路径一致 |

ID 在各对象类别中唯一，选项在所属盘内唯一。主绑定顺序沿用编辑器规则。填空片段按结构读取，保留段内换行和标点。旧编辑器曾写入的非活动转盘字段（`summary`、`silent`、`quiet`、`summaryStage` 等）由导出规范化移除。

## 提示词快照

标准导出将所有项目可用的有效默认提示词和字数上限写入 `promptSnapshot.defaults`，实际选用的命名预设写入 `presets`。手写文件可省略部分或全部默认值，解析时以随应用发布的默认值补齐。引用的命名预设必须随文件提供。导出遇到已经失效的选择时记录提示并将该选择切换为原本生效的默认值。

生成请求继续遵循项目与条目提示词的现有优先级。导入项目只从自己的快照读取默认值和命名预设。项目编辑和预览也使用同一来源。字数限制继续沿用润色按原文长度调整的逻辑。

## 如何产出或修改项目文件

生成新项目时，先确定玩法、转盘顺序和文本栏，再为条目及槽位分配稳定 ID。填空栏将字面文本和槽位拆为有序的 `parts`，槽位的 `wheel` 使用转盘 ID。转盘补写用 `main` 和 `secondary`。同名转盘以 ID 区分，序号由界面根据数组位置显示。输出完整 JSON 对象并以 UTF-8 保存。Markdown 围栏只用于本文排版，复制示例时取围栏里的内容。

修改既有项目时，从原文件复制完整结构，仅改用户指定字段。例如给现有盘增加一项时，为新项分配新 ID 并使权重仍合计 10000；沿用已有选项 ID、引用、顺序、专用提示词和快照。调整绑定只改目标槽位的 `wheel`，避免将字面文本合并进槽位。删除转盘时同时修正引用它的规则、绑定和出现位置。导入修改后的完整文件会创建独立副本。

解析先检查版本、结构和字段类型，再检查 ID、引用、权重和现有项目规则。收到错误时按字段路径定位，例如 `project.texts[0].parts[1].wheel` 指向首个文本栏的第二个片段。格式错误时检查 JSON 语法和编码；引用错误时核对 ID、所属转盘及前后顺序。校验或保存失败会保留当前项目与进度。

## 可直接导入的示例

### 最小项目

```json
{
  "format": "turn-a-story-project",
  "version": 1,
  "project": {
    "name": "今日天气",
    "mode": "fill",
    "wheels": [
      {
        "id": "weather",
        "title": "天气",
        "options": [
          { "id": "sunny", "label": "晴天", "weight": 5000 },
          { "id": "rainy", "label": "雨天", "weight": 5000 }
        ]
      }
    ],
    "texts": []
  }
}
```

### 带规则、绑定和专用提示词的项目

```json
{
  "format": "turn-a-story-project",
  "version": 1,
  "project": {
    "id": "port-demo",
    "name": "港口来信 🐚",
    "mode": "story",
    "premise": "一封来信改变了启航计划。",
    "stageBackgrounds": { "启航": "码头还有一盏灯亮着。" },
    "factionLimits": { "港务组": 2 },
    "settings": { "undo": true },
    "promptSnapshot": {
      "defaults": {
        "play.functional.wheelText": { "prompt": "写一小段港口故事。", "limit": 110 }
      },
      "presets": {
        "port-live": { "path": "play.auxiliary.live", "name": "港口来信", "prompt": "给出符合港口气氛的选项。" }
      }
    },
    "wheels": [
      {
        "id": "weather",
        "title": "天气",
        "stage": "启航",
        "options": [
          { "id": "clear", "label": "晴天", "weight": 5000, "color": "#ffc857" },
          { "id": "storm", "label": "风暴", "weight": 5000, "color": "#5fd0bd" }
        ]
      },
      {
        "id": "action",
        "title": "行动",
        "stage": "启航",
        "castFaction": "港务组",
        "group": "港口行动",
        "live": true,
        "promptChoice": { "preset": "port-live" },
        "options": [
          { "id": "leave", "label": "离港", "weight": 5000 },
          { "id": "wait", "label": "等消息", "weight": 5000 }
        ],
        "rules": [{ "when": [{ "wheel": "weather", "option": "storm" }], "reject": ["leave"] }]
      }
    ],
    "texts": [
      {
        "id": "arrival",
        "kind": "fill",
        "parts": [
          { "text": "今日天气：" },
          { "id": "weather-slot", "hint": "天气", "wheel": "weather" },
          { "text": "。\n码头的灯仍然亮着。" }
        ]
      },
      {
        "id": "departure",
        "kind": "wheelText",
        "main": ["action"],
        "secondary": ["weather"],
        "promptChoice": { "own": "从收信人的视角写一段。" }
      }
    ]
  }
}
```
