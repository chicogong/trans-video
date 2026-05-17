# Trans-Video 技术设计文档

## 一、项目概述

Trans-Video 是一个视频翻译配音服务，提供从视频上传到配音输出的完整流程，内置 Web 上传界面，采用异步任务模型。

### 核心功能

1. 提取视频音频
2. ASR 语音识别（带时间戳）
3. 批量机器翻译
4. 并行 TTS 语音合成
5. 按时间轴合成完整音轨
6. 音视频混流输出
7. 生成 SRT 字幕

上传后立即返回 `job_id`，流水线在后台异步执行，客户端通过状态接口轮询进度。

## 二、技术架构

### 2.1 技术栈

- **运行环境**: Node.js (>=18.0.0)
- **Web 框架**: Express.js
- **文件上传**: multer
- **音视频处理**: ffmpeg-static
- **HTTP 客户端**: axios
- **前端**: 原生 HTML/CSS/JavaScript（无构建步骤）
- **测试**: Node.js 内置测试运行器（`node:test`）

### 2.2 目录结构

```
trans-video/
├── src/
│   ├── server.js              # Express 服务入口（导出 app，静态托管 Web UI）
│   ├── config/
│   │   └── index.js           # 统一配置管理
│   ├── routes/
│   │   └── translate.js       # 翻译 / 任务相关 API 路由
│   ├── services/
│   │   ├── pipeline.js        # 核心流水线编排（带进度回调）
│   │   ├── jobStore.js        # 任务存储（内存 Map + JSON 持久化）
│   │   ├── ffmpeg.js          # ffmpeg 音视频处理
│   │   ├── asr.js             # 腾讯云 ASR 服务
│   │   ├── mt.js              # 大模型批量翻译服务
│   │   └── tts.js             # Minimax 并行 TTS 服务
│   └── utils/
│       ├── srt.js             # SRT 字幕生成
│       └── concurrency.js     # 并发控制工具
├── public/                    # Web 上传界面（index.html / style.css / app.js）
├── test/                      # 单元 / 集成测试（node:test）
├── jobs/                      # 任务工作目录（自动创建）
├── uploads/                   # 上传临时目录（自动创建）
└── package.json
```

### 2.3 核心数据结构

#### Segment（贯穿流水线的片段结构）

```typescript
type Segment = {
  id: number;            // 片段序号（从 1 开始）
  start: number;         // 开始时间（秒）
  end: number;           // 结束时间（秒）
  text?: string;         // ASR 原文
  src_text?: string;     // 源语言文本
  tgt_text?: string;     // 目标语言文本
  audio_path?: string;   // TTS 生成的音频路径（仅 TTS 阶段）
  tts_duration?: number; // TTS 音频时长（仅 TTS 阶段）
};
```

#### Job（任务记录）

```typescript
type Job = {
  id: string;            // 任务 ID（<时间戳>-<随机串>）
  state: 'queued' | 'processing' | 'done' | 'error';
  step: number;          // 当前步骤 0..7
  totalSteps: number;    // 总步骤数（7）
  label: string;         // 当前步骤描述
  percent: number;       // 进度百分比 0..100
  createdAt: string;     // ISO 时间
  updatedAt: string;     // ISO 时间
  input: {               // 输入元数据
    fileName, fileSizeMB, sourceLang, targetLang, voiceId
  };
  workDir: string;       // 任务工作目录
  result: null | {       // 完成后填充
    textSrc, textTgt, outputVideoPath, dubbedWavPath, subtitlePath
  };
  error: null | string;  // 失败时的错误信息
};
```

## 三、核心模块设计

### 3.1 服务入口 (server.js)

- 启动 Express，注册中间件（JSON 解析、请求日志、CORS）
- 静态托管 `public/` Web 界面（`/` 即为上传页面）
- 提供 `/health` 健康检查
- 导出 `app`，仅在被直接运行时 `listen()`（便于测试导入）
- 优雅关闭、未捕获异常 / Promise 处理

### 3.2 API 路由 (routes/translate.js)

采用**异步任务**模型。

| 接口 | 说明 |
| --- | --- |
| `POST /api/translate-video` | 上传视频，创建任务，返回 `202` + `job_id` |
| `GET /api/jobs` | 列出最近任务（按创建时间倒序） |
| `GET /api/jobs/:id` | 查询任务状态与进度 |
| `GET /api/jobs/:id/download/:type` | 下载结果文件（`video` / `audio` / `subtitle`） |

POST 校验文件与参数后创建任务并**立即响应**；流水线在后台执行（不阻塞响应），通过 `onProgress` 回调更新任务状态，结束后置为 `done` / `error`。错误码：`MISSING_FILE`、`INVALID_PARAMS`、`JOB_NOT_FOUND`、`DOWNLOAD_TYPE_INVALID`、`FILE_NOT_READY`。

### 3.3 核心流水线 (services/pipeline.js)

7 步处理流程，每步开始前通过 `onProgress({ step, totalSteps, label, percent })` 上报进度：

```
视频文件
  ↓ [1] 提取音频      audio_16k.wav
  ↓ [2] ASR 识别      返回 segments
  ↓ [3] 批量翻译      补充 tgt_text
  ↓ [4] 并行 TTS 合成  tts_seg_X.wav
  ↓ [5] 时间轴合成    dubbed.wav
  ↓ [6] 音视频混流    dubbed.mp4
  ↓ [7] 生成字幕      subtitle_xx.srt
```

`runTranslatePipeline` 接受可选 `onProgress` 回调；服务模块以对象方式引入并通过方法调用，便于测试 mock。

### 3.4 任务存储 (services/jobStore.js)

- 内存 `Map` 保存任务记录，同时持久化为 `jobs/<id>/job.json`
- `createJob` / `getJob`（内存未命中时回退读盘）/ `updateJob` / `listJobs`
- 状态机：`queued → processing → done | error`

### 3.5 ffmpeg 处理 (services/ffmpeg.js)

#### extractAudio()
提取 16kHz 单声道 WAV，用于 ASR 识别。

```bash
ffmpeg -i input.mp4 -vn -acodec pcm_s16le -ar 16000 -ac 1 audio_16k.wav
```

#### buildTimeline()
使用 `adelay` + `amix` 按时间戳合成多段音频：每段用 `adelay` 延迟到对应时间点，再用 `amix` 混合。

```bash
ffmpeg -i seg1.wav -i seg2.wav \
  -filter_complex "[0:a]adelay=0|0[a0];[1:a]adelay=5000|5000[a1];[a0][a1]amix=inputs=2:normalize=0[aout]" \
  -map "[aout]" dubbed.wav
```

#### muxVideo()
将新音轨与原视频画面混流。

```bash
ffmpeg -i input.mp4 -i dubbed.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -shortest output.mp4
```

#### probeDuration()
探测媒体时长。**注意**：`ffmpeg-static` 不附带 `ffprobe` 二进制，因此通过解析 `ffmpeg -i` 输出中的 `Duration` 行来获取时长，而非调用 ffprobe。

### 3.6 ASR 服务 (services/asr.js)

腾讯云录音文件识别（`CreateRecTask` + `DescribeTaskStatus` 轮询），使用 TC3-HMAC-SHA256 签名。中文 `16k_zh` / 英文 `16k_en` 引擎，自动时间戳分段。内联（base64）上传前会校验音频大小上限（`config.tencent.asr.maxInlineAudioMB`）。

```javascript
transcribe(audioPath, sourceLang) -> { segments: Segment[] }
```

### 3.7 翻译服务 (services/mt.js)

基于 OpenAI 兼容接口的大模型翻译，支持 OpenAI、Azure OpenAI、通义千问、智谱 AI、DeepSeek 等。将片段按 `config.llm.batchSize` 分批，**每批一次请求**（要求模型返回 JSON 数组），保留上下文、减少请求数；批次调用失败、响应无法解析或长度不符时，自动回退为该批逐段翻译。

```javascript
translateSegments(segments, sourceLang, targetLang) -> Segment[]  // 带 src_text / tgt_text
```

### 3.8 TTS 服务 (services/tts.js)

Minimax 语音合成。通过 `mapWithConcurrency` **并行合成**多个片段（并发数 `config.minimax.concurrency`），结果保持顺序；自动 MP3→WAV、16kHz 输出；空文本生成静音占位。

```javascript
ttsSegments(mtSegments, targetLang, voiceId, workDir)
  -> { segments: Segment[], totalDurationSec: number }
```

### 3.9 字幕生成 (utils/srt.js)

将 segments 转换为标准 SRT 格式字幕文件。

### 3.10 并发工具 (utils/concurrency.js)

`mapWithConcurrency(items, limit, asyncFn)` — 限并发的 map：最多 `limit` 个任务同时执行，结果按输入顺序返回，首个错误即拒绝。

### 3.11 Mock 服务 (services/mock.js)

当 `config.mockServices` 为 true（环境变量 `MOCK_SERVICES=1`）时，asr / mt / tts 改用本模块的本地实现，跳过对腾讯云、大模型、Minimax 的真实调用；ffmpeg 处理仍真实执行，因此流水线仍产出真实的视频 / 音频 / 字幕文件。便于离线开发、演示与端到端测试。

## 四、数据流转

### 4.1 任务生命周期

```
POST 上传
  → createJob (queued) → 响应 202 { job_id }
  → updateJob (processing) → 流水线 7 步（onProgress 持续 updateJob）
  → updateJob (done, result)  或  updateJob (error, message)

客户端轮询 GET /api/jobs/:id 获取进度；done 后通过下载接口取回结果。
```

### 4.2 任务工作目录

```
jobs/<jobId>/
├── job.json          # 任务状态与元数据
├── input.mp4         # 原始视频
├── audio_16k.wav     # 提取的音频
├── tts_seg_*.wav     # TTS 音频片段
├── dubbed.wav        # 合成的完整音轨
├── dubbed.mp4        # 最终输出视频
└── subtitle_xx.srt   # 字幕文件
```

## 五、测试

使用 Node.js 内置测试运行器（`npm test`），共 53 个用例，全部离线运行：

| 测试文件 | 覆盖内容 |
| --- | --- |
| `srt` | SRT 时间格式与字幕生成 |
| `asr` | 腾讯云 TC3 签名、ASR 结果解析 |
| `mt` | 批量翻译、回退逻辑（mock axios） |
| `concurrency` | 并发上限、顺序保持、错误传播 |
| `ffmpeg` | 真实 ffmpeg 的提音频 / 合成 / 混流 / 时长探测 |
| `jobStore` | 任务生命周期与 JSON 持久化 |
| `pipeline` | 7 步进度上报（mock 各服务） |
| `api` | HTTP 接口行为（mock 流水线） |
| `mock` | Mock 模式下真实 ffmpeg + 模拟服务的端到端流水线 |

## 六、扩展方向

- 任务持久化到数据库 / Redis（当前为内存 Map + JSON 文件）
- 引入任务队列与并发上限控制
- 大音频改用 URL 方式上传 ASR，突破内联大小限制
- 翻译结果缓存
- 文件存储改用对象存储（如腾讯云 COS）
- 进度推送（WebSocket / SSE）替代轮询
- 用户认证与接口限流
- TTS 时长与原片段时长对齐（变速 / 留白）

## 七、注意事项

### 7.1 安全性
- 校验上传文件类型与大小
- 下载接口通过任务记录定位文件，避免路径遍历
- 敏感信息通过 `.env` 注入，集中在 `config/index.js`

### 7.2 资源管理
- 定期清理过期任务目录
- 限制并发任务数量，监控磁盘空间

### 7.3 错误处理
- 每个步骤输出详细日志
- 失败信息写入任务记录的 `error` 字段，客户端可查询

## 八、许可证

MIT License
