# Trans-Video 视频翻译配音服务

一个基于 Node.js 的视频翻译配音服务，提供从视频上传到配音输出的完整流程，内置 Web 上传界面与异步任务处理。

## 功能特性

- ✅ Web 上传界面（拖拽上传、实时进度、在线预览、结果下载）
- ✅ 异步任务处理（上传即返回 `job_id`，后台流水线处理）
- ✅ 任务状态查询与进度上报（7 步流水线进度）
- ✅ 音频提取（ffmpeg）
- ✅ ASR 语音识别（返回带时间戳的 segments）
- ✅ 批量机器翻译（合并多段一次请求保留上下文，解析失败自动回退逐段翻译）
- ✅ 并行 TTS 语音合成（可配置并发数）
- ✅ 时间轴音频合成
- ✅ 音视频混流输出
- ✅ SRT 字幕生成
- ✅ 结果文件下载（视频 / 音频 / 字幕）

## 技术栈

- **后端框架**: Express.js
- **音视频处理**: ffmpeg-static
- **文件上传**: multer
- **HTTP 客户端**: axios
- **前端**: 原生 HTML/CSS/JavaScript（无构建步骤）
- **测试**: Node.js 内置测试运行器（`node:test`）
- **ASR 服务**: 腾讯云语音识别
- **翻译服务**: 大模型翻译（OpenAI / 通义千问 / 智谱 / DeepSeek 等 OpenAI 兼容接口）
- **TTS 服务**: Minimax 语音合成

## 项目结构

```
trans-video/
├── src/
│   ├── server.js              # Express 服务入口（导出 app，静态托管 Web UI）
│   ├── config/
│   │   └── index.js           # 统一配置管理
│   ├── routes/
│   │   └── translate.js       # 翻译 / 任务相关 API 路由
│   ├── services/
│   │   ├── pipeline.js        # 核心流水线（带进度回调）
│   │   ├── jobStore.js        # 任务存储（内存 + JSON 持久化）
│   │   ├── ffmpeg.js          # ffmpeg 封装：提音频/合成/混流/时长探测
│   │   ├── asr.js             # 腾讯云 ASR
│   │   ├── mt.js              # 大模型批量翻译
│   │   └── tts.js             # Minimax 并行 TTS
│   └── utils/
│       ├── srt.js             # SRT 字幕生成
│       └── concurrency.js     # 并发控制工具
├── public/                    # Web 上传界面（index.html / style.css / app.js）
├── test/                      # 单元 / 集成测试（node:test）
├── jobs/                      # 任务工作目录（自动创建）
├── uploads/                   # 上传临时目录（自动创建）
├── package.json
└── README.md
```

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

编辑 `.env`，填入腾讯云 / 大模型 / Minimax 的 API 密钥（详见下方「API 密钥获取」）。

### 3. 启动服务

```bash
npm start              # 默认端口 3000
PORT=8080 npm start    # 指定端口
```

### 4. 打开 Web 界面

浏览器访问 `http://localhost:3000/`，拖入视频、选择语言与音色，点击「开始翻译配音」。
页面会实时展示 7 步流水线进度，完成后可在线预览并下载结果视频 / 音频 / 字幕。

## Web 界面

内置的单页 Web 界面（`public/`）由服务静态托管，开箱即用：

- 拖拽或点击上传视频，自动校验文件类型与大小
- 选择源语言、目标语言、配音音色
- 实时进度条与分步状态展示
- 完成后在线预览配音视频，下载视频 / 音频 / SRT 字幕
- 「最近任务」面板查看并重新打开历史任务

## API 接口

服务采用**异步任务**模型：上传后立即返回 `job_id`，流水线在后台执行，通过状态接口轮询进度。

### POST /api/translate-video

上传视频，创建翻译配音任务。

**请求参数（multipart/form-data）：**

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `file` | 是 | 视频文件（最大 500MB） |
| `source_lang` | 否 | 源语言代码，默认 `zh` |
| `target_lang` | 否 | 目标语言代码，默认 `en` |
| `voice_id` | 否 | TTS 音色 ID，默认 `default_voice` |

**响应（202 Accepted）：**

```json
{ "status": "ok", "job_id": "1779002087120-s6p8if", "state": "queued" }
```

```bash
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@video.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en" \
  -F "voice_id=en-female"
```

### GET /api/jobs/:id

查询任务状态与进度。

```json
{
  "status": "ok",
  "job": {
    "id": "1779002087120-s6p8if",
    "state": "processing",
    "step": 3,
    "total_steps": 7,
    "label": "Translating (zh -> en)",
    "percent": 28,
    "created_at": "2026-05-17T07:14:47.000Z",
    "updated_at": "2026-05-17T07:14:52.000Z",
    "input": {
      "file_name": "video.mp4",
      "file_size_mb": 12.3,
      "source_lang": "zh",
      "target_lang": "en",
      "voice_id": "en-female"
    },
    "result": null,
    "error": null,
    "downloads": {
      "video": "/api/jobs/1779002087120-s6p8if/download/video",
      "audio": "/api/jobs/1779002087120-s6p8if/download/audio",
      "subtitle": "/api/jobs/1779002087120-s6p8if/download/subtitle"
    }
  }
}
```

- `state`：`queued` → `processing` → `done` / `error`
- 任务完成后 `result` 为 `{ "text_src": "原文", "text_tgt": "译文" }`
- 任务失败时 `error` 为错误信息字符串

### GET /api/jobs

列出最近任务（按创建时间倒序）。

### GET /api/jobs/:id/download/:type

下载任务结果文件，`type` 为 `video` / `audio` / `subtitle`。任务未完成时返回 `404 FILE_NOT_READY`。

```bash
curl -O -J http://localhost:3000/api/jobs/<job_id>/download/video
```

### GET /health

服务健康检查。

## 数据流程

```
1. 视频上传      → 创建任务，返回 job_id（state=queued）
2. 提取音频      (audio_16k.wav)
3. ASR 识别      (带时间戳的 segments)
4. 批量翻译      (补充 tgt_text)
5. 并行 TTS 合成  (tts_seg_X.wav)
6. 时间轴合成    (dubbed.wav)
7. 音视频混流    (dubbed.mp4)
8. 生成 SRT 字幕  (subtitle_xx.srt) → state=done
```

## 核心数据结构

```typescript
type Segment = {
  id: number;          // 片段序号（从 1 开始）
  start: number;       // 开始时间（秒）
  end: number;         // 结束时间（秒）
  text?: string;       // ASR 原文
  src_text?: string;   // 源语言文本
  tgt_text?: string;   // 目标语言文本
};
```

## 服务说明

### ASR 服务（腾讯云语音识别）

腾讯云录音文件识别，支持中文（`16k_zh`）、英文（`16k_en`）引擎、自动时间戳分段、异步轮询。
超大音频会在内联上传前被拦截（见 `config.tencent.asr.maxInlineAudioMB`）。
配置文件：`src/services/asr.js`

### 翻译服务（大模型）

基于 OpenAI 兼容接口的大模型翻译，**批量翻译**多段文本（每批 `config.llm.batchSize` 段）以保留上下文、减少请求数；批次解析失败时自动回退为逐段翻译。
支持 OpenAI、Azure OpenAI、通义千问、智谱 AI、DeepSeek 等。
配置文件：`src/services/mt.js`

### TTS 服务（Minimax）

Minimax 语音合成，**并行合成**多个片段（并发数 `config.minimax.concurrency`），自动 MP3 → WAV、16kHz 输出。
配置文件：`src/services/tts.js`

**可用音色 ID：** `default_voice`（男声-青涩）、`zh-female`（女声-少女）、`zh-male`（男声-青涩）、`en-female`（女声-御姐）、`en-male`（男声-精英）

## 配置

所有配置集中在 `src/config/index.js`，敏感信息通过 `.env` 注入。常用可调项：

| 配置 | 说明 | 默认 |
| --- | --- | --- |
| `llm.batchSize` | 每批翻译合并的片段数 | 20 |
| `minimax.concurrency` | TTS 并行合成并发数 | 4 |
| `tencent.asr.maxInlineAudioMB` | 内联上传音频大小上限 | 100 |
| `upload.maxFileSize` | 上传视频大小上限 | 500MB |

## Mock 模式（离线运行 / 演示）

设置环境变量 `MOCK_SERVICES=1` 启动服务，即可在**没有任何真实 API 密钥**的情况下跑通完整流水线：

```bash
MOCK_SERVICES=1 npm start
```

此模式下 ASR / 翻译 / TTS 改用本地模拟实现（不调用腾讯云、大模型、Minimax），而 ffmpeg 的提音频、合成音轨、混流仍真实执行 —— 因此仍会产出真实的视频、音频与字幕文件。适合离线开发、演示与端到端测试。

## 测试

项目使用 Node.js 内置测试运行器（无需额外依赖）：

```bash
npm test
```

覆盖 SRT 生成、腾讯云签名、批量翻译与回退、并发控制、ffmpeg 音视频处理（真实 ffmpeg）、任务存储、流水线进度、HTTP API、Mock 模式端到端流水线等共 53 个用例。

代码检查与格式化：

```bash
npm run lint      # ESLint 检查
npm run format    # Prettier 格式化
```

## API 密钥获取

- **腾讯云 ASR**: <https://console.cloud.tencent.com/cam/capi>
- **大模型翻译**:
  - OpenAI: <https://platform.openai.com/api-keys>
  - 通义千问: <https://dashscope.console.aliyun.com/apiKey>
  - 智谱AI: <https://open.bigmodel.cn/usercenter/apikeys>
  - DeepSeek: <https://platform.deepseek.com/api_keys>
- **Minimax TTS**: <https://www.minimaxi.com/user-center/basic-information>

## 许可证

MIT License - 详见 [LICENSE](LICENSE) 文件

## 作者

chico

## 贡献

欢迎提交 Issue 和 Pull Request！
