# Trans-Video 技术设计文档

## 一、项目概述

Trans-Video 是一个视频翻译配音服务，提供从视频上传到配音输出的完整流程。

### 核心功能

1. 提取视频音频
2. ASR 语音识别（带时间戳）
3. 逐段机器翻译
4. 逐段 TTS 语音合成
5. 按时间轴合成完整音轨
6. 音视频混流输出
7. 生成 SRT 字幕

## 二、技术架构

### 2.1 技术栈

- **运行环境**: Node.js (>=14.0.0)
- **Web 框架**: Express.js
- **文件上传**: multer
- **音视频处理**: ffmpeg-static
- **HTTP 客户端**: axios

### 2.2 目录结构

```
trans-video/
├── src/
│   ├── server.js              # Express 服务入口
│   ├── routes/
│   │   └── translate.js       # API 路由处理
│   ├── services/
│   │   ├── pipeline.js        # 核心流水线编排
│   │   ├── ffmpeg.js          # ffmpeg 音视频处理
│   │   ├── asr.js             # ASR 服务接口
│   │   ├── mt.js              # 翻译服务接口
│   │   └── tts.js             # TTS 服务接口
│   └── utils/
│       └── srt.js             # SRT 字幕生成
├── jobs/                      # 任务工作目录
├── uploads/                   # 上传临时目录
├── package.json
└── README.md
```

### 2.3 核心数据结构

```typescript
// Segment - 贯穿整个流程的核心数据结构
type Segment = {
  id: number;           // 片段序号（从 1 开始）
  start: number;        // 开始时间（秒）
  end: number;          // 结束时间（秒）
  text?: string;        // ASR 原文
  src_text?: string;    // 源语言文本
  tgt_text?: string;    // 目标语言文本
  audio_path?: string;  // TTS 生成的音频路径（仅 TTS 阶段）
  tts_duration?: number; // TTS 音频时长（仅 TTS 阶段）
};
```

## 三、核心模块设计

### 3.1 服务入口 (server.js)

- 启动 Express 服务器
- 注册路由中间件
- 提供健康检查接口

### 3.2 API 路由 (routes/translate.js)

**接口**: `POST /api/translate-video`

**请求参数**:
- `file`: 视频文件（multipart/form-data）
- `source_lang`: 源语言代码
- `target_lang`: 目标语言代码
- `voice_id`: TTS 语音 ID（可选）

**响应格式**:
```json
{
  "status": "ok",
  "job_id": "1234567890",
  "source_lang": "zh",
  "target_lang": "en",
  "text_src": "原文...",
  "text_tgt": "译文...",
  "audio_path": "jobs/xxx/dubbed.wav",
  "video_path": "jobs/xxx/dubbed.mp4",
  "subtitle_path": "jobs/xxx/subtitle_en.srt"
}
```

### 3.3 核心流水线 (services/pipeline.js)

完整的 7 步处理流程：

```
视频文件
  ↓
[1] 提取音频 (audio_16k.wav)
  ↓
[2] ASR 识别 (返回 segments)
  ↓
[3] 机器翻译 (补充 tgt_text)
  ↓
[4] TTS 合成 (生成 seg_X.wav)
  ↓
[5] 时间轴合成 (dubbed.wav)
  ↓
[6] 音视频混流 (dubbed.mp4)
  ↓
[7] 生成字幕 (subtitle_xx.srt)
```

### 3.4 ffmpeg 处理 (services/ffmpeg.js)

#### 3.4.1 extractAudio()
提取 16kHz 单声道 WAV 音频，用于 ASR 识别。

```bash
ffmpeg -i input.mp4 -vn -acodec pcm_s16le -ar 16000 -ac 1 audio_16k.wav
```

#### 3.4.2 buildTimeline()
使用 adelay + amix 按时间戳合成多段音频。

**原理**:
- 每个音频片段使用 `adelay` 滤镜延迟到对应时间点
- 使用 `amix` 滤镜混合所有延迟后的音频

```bash
ffmpeg -i seg1.wav -i seg2.wav -i seg3.wav \
  -filter_complex "[0:a]adelay=0|0[a0];[1:a]adelay=5000|5000[a1];[2:a]adelay=10000|10000[a2];[a0][a1][a2]amix=inputs=3:normalize=0[aout]" \
  -map "[aout]" dubbed.wav
```

#### 3.4.3 muxVideo()
将新音轨与原视频画面混流。

```bash
ffmpeg -i input.mp4 -i dubbed.wav \
  -map 0:v:0 -map 1:a:0 \
  -c:v copy -c:a aac \
  -shortest output.mp4
```

### 3.5 ASR 服务 (services/asr.js)

**接口**:
```javascript
async function transcribe(audioPath, sourceLang)
  -> { segments: Segment[] }
```

**待实现**: 需要接入实际 ASR 服务商 API

**可选服务商**:
- 腾讯云 ASR
- 阿里云智能语音
- 讯飞开放平台
- Azure Speech Services
- Google Cloud Speech-to-Text
- OpenAI Whisper API

### 3.6 翻译服务 (services/mt.js)

**接口**:
```javascript
async function translateSegments(segments, sourceLang, targetLang)
  -> Segment[]  // 带 src_text 和 tgt_text
```

**待实现**: 需要接入实际翻译服务商 API

**可选服务商**:
- 腾讯云机器翻译
- 阿里云机器翻译
- 百度翻译 API
- Google Translate API
- DeepL API
- OpenAI GPT（通过 prompt）

### 3.7 TTS 服务 (services/tts.js)

**接口**:
```javascript
async function ttsSegments(mtSegments, targetLang, voiceId, workDir)
  -> {
    segments: Array<{ id, start, end, tgt_text, audio_path, tts_duration }>,
    totalDurationSec: number
  }
```

**待实现**: 需要接入实际 TTS 服务商 API

**可选服务商**:
- 腾讯云语音合成
- 阿里云智能语音
- 讯飞语音合成
- Azure Speech Services
- Google Cloud Text-to-Speech
- OpenAI TTS API
- ElevenLabs

### 3.8 字幕生成 (utils/srt.js)

将 segments 转换为标准 SRT 格式字幕文件。

**SRT 格式示例**:
```
1
00:00:00,000 --> 00:00:05,000
这是第一句字幕

2
00:00:05,500 --> 00:00:10,000
这是第二句字幕
```

## 四、数据流转

### 4.1 完整数据流

```
1. 上传视频文件
   → 保存到 jobs/{jobId}/input.mp4

2. 提取音频
   → jobs/{jobId}/audio_16k.wav

3. ASR 识别
   audio_16k.wav → [{id:1, start:0, end:5, text:"原文"}]

4. 机器翻译
   segments → [{id:1, start:0, end:5, src_text:"原文", tgt_text:"译文"}]

5. TTS 合成
   segments → jobs/{jobId}/tts_seg_1.wav, tts_seg_2.wav, ...

6. 时间轴合成
   tts_seg_*.wav → jobs/{jobId}/dubbed.wav

7. 音视频混流
   input.mp4 + dubbed.wav → jobs/{jobId}/dubbed.mp4

8. 生成字幕
   segments → jobs/{jobId}/subtitle_en.srt
```

### 4.2 任务工作目录结构

```
jobs/
└── {jobId}/
    ├── input.mp4           # 原始视频
    ├── audio_16k.wav       # 提取的音频
    ├── tts_seg_1.wav       # TTS 音频片段
    ├── tts_seg_2.wav
    ├── ...
    ├── dubbed.wav          # 合成的完整音轨
    ├── dubbed.mp4          # 最终输出视频
    └── subtitle_en.srt     # 字幕文件
```

## 五、实现指南

### 5.1 环境准备

```bash
# 安装依赖
npm install

# 启动服务
npm start
```

### 5.2 接入 ASR 服务

编辑 [src/services/asr.js](src/services/asr.js)，实现 `transcribe()` 函数。

**示例代码框架**:
```javascript
async function transcribe(audioPath, sourceLang) {
  // 1. 读取音频文件
  const audioBuffer = fs.readFileSync(audioPath);

  // 2. 调用 ASR API
  const resp = await axios.post('YOUR_ASR_API_URL', {
    audio: audioBuffer.toString('base64'),
    language: sourceLang,
  }, {
    headers: {
      'Authorization': `Bearer ${process.env.ASR_API_KEY}`
    }
  });

  // 3. 转换为标准格式
  return {
    segments: resp.data.segments.map((s, idx) => ({
      id: idx + 1,
      start: s.start_time,
      end: s.end_time,
      text: s.text,
    }))
  };
}
```

### 5.3 接入翻译服务

编辑 [src/services/mt.js](src/services/mt.js)，实现 `callMtApi()` 函数。

### 5.4 接入 TTS 服务

编辑 [src/services/tts.js](src/services/tts.js)，实现 `callTtsApi()` 函数。

## 六、测试

### 6.1 健康检查

```bash
curl http://localhost:3000/health
```

### 6.2 翻译配音接口

```bash
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@/path/to/video.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en" \
  -F "voice_id=en-US-female"
```

## 七、扩展方向

### 7.1 功能扩展

- 支持批量视频处理
- 添加任务队列（如 Bull）
- 支持任务状态查询
- 支持任务取消
- 添加进度推送（WebSocket/SSE）

### 7.2 性能优化

- 使用 Redis 缓存 ASR/翻译结果
- 异步处理，返回任务 ID
- 并行处理多个 TTS 片段
- 使用 CDN 分发结果文件

### 7.3 部署优化

- 使用腾讯云 COS 存储文件
- 使用腾讯云 CVM/容器部署
- 配置负载均衡
- 监控和日志收集

## 八、注意事项

### 8.1 安全性

- 验证上传文件格式和大小
- 防止路径遍历攻击
- 限制 API 调用频率
- 使用环境变量存储敏感信息

### 8.2 资源管理

- 定期清理过期的任务文件
- 限制并发任务数量
- 监控磁盘空间使用

### 8.3 错误处理

- 每个步骤添加详细错误日志
- 失败时清理临时文件
- 提供友好的错误信息

## 九、许可证

MIT License
