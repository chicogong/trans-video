# Trans-Video 视频翻译配音服务

一个基于 Node.js 的视频翻译配音服务，支持完整的视频翻译配音流程。

## 功能特性

- ✅ 视频文件上传
- ✅ 音频提取（ffmpeg）
- ✅ ASR 语音识别（返回带时间戳的 segments）
- ✅ 机器翻译（逐段翻译）
- ✅ TTS 语音合成（逐段生成音频）
- ✅ 时间轴音频合成
- ✅ 音视频混流输出
- ✅ SRT 字幕生成

## 技术栈

- **后端框架**: Express.js
- **音视频处理**: ffmpeg-static
- **文件上传**: multer
- **HTTP 客户端**: axios
- **ASR 服务**: 腾讯云语音识别
- **翻译服务**: 大模型翻译（支持 OpenAI/Claude/国产大模型等）
- **TTS 服务**: Minimax 语音合成

## 项目结构

```
trans-video/
├── src/
│   ├── server.js              # 服务入口
│   ├── routes/
│   │   └── translate.js       # /api/translate-video 路由
│   ├── services/
│   │   ├── pipeline.js        # 主流水线：提音频+ASR+MT+TTS+合成
│   │   ├── ffmpeg.js          # ffmpeg 封装：提音频/时间轴合成/mux
│   │   ├── asr.js             # ASR 提供方（待接入实际服务）
│   │   ├── mt.js              # 翻译提供方（待接入实际服务）
│   │   └── tts.js             # TTS 提供方（待接入实际服务）
│   └── utils/
│       └── srt.js             # SRT 字幕生成工具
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

复制 `.env.example` 文件为 `.env` 并填入实际的 API 密钥：

```bash
cp .env.example .env
```

编辑 `.env` 文件，填入以下配置：

```env
# 腾讯云 ASR 配置
TENCENT_SECRET_ID=your_tencent_secret_id
TENCENT_SECRET_KEY=your_tencent_secret_key
TENCENT_REGION=ap-guangzhou

# 大模型翻译配置
LLM_API_KEY=your_llm_api_key
LLM_API_BASE=https://api.openai.com/v1
LLM_MODEL=gpt-4

# Minimax TTS 配置
MINIMAX_API_KEY=your_minimax_api_key
MINIMAX_GROUP_ID=your_minimax_group_id

# 服务端口
PORT=3000
```

**获取 API 密钥：**

- **腾讯云 ASR**: [访问控制台获取 SecretId 和 SecretKey](https://console.cloud.tencent.com/cam/capi)
- **大模型翻译**:
  - OpenAI: [获取 API Key](https://platform.openai.com/api-keys)
  - 通义千问: [获取 API Key](https://dashscope.console.aliyun.com/apiKey)
  - 智谱AI: [获取 API Key](https://open.bigmodel.cn/usercenter/apikeys)
  - DeepSeek: [获取 API Key](https://platform.deepseek.com/api_keys)
- **Minimax TTS**: [获取 API Key 和 Group ID](https://www.minimaxi.com/user-center/basic-information)

### 3. 启动服务

```bash
# 启动服务（默认端口 3000）
npm start

# 或指定端口
PORT=8080 npm start
```

## API 接口

### POST /api/translate-video

上传视频文件并进行翻译配音。

**请求参数：**

- `file`: 视频文件（multipart/form-data）
- `source_lang`: 源语言代码（如 `zh`）
- `target_lang`: 目标语言代码（如 `en`）
- `voice_id`: TTS 语音 ID（可选，默认 `default_voice`）

**示例：**

```bash
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@/path/to/video.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en" \
  -F "voice_id=en-US-female"
```

**响应示例：**

```json
{
  "status": "ok",
  "job_id": "1234567890",
  "source_lang": "zh",
  "target_lang": "en",
  "text_src": "原文文本...",
  "text_tgt": "翻译文本...",
  "audio_path": "jobs/1234567890/dubbed.wav",
  "video_path": "jobs/1234567890/dubbed.mp4",
  "subtitle_path": "jobs/1234567890/subtitle_en.srt"
}
```

## 数据流程

```
1. 视频上传
   ↓
2. 提取音频 (audio_16k.wav)
   ↓
3. ASR 识别 (返回带时间戳的 segments)
   ↓
4. 逐段翻译 (补充 tgt_text)
   ↓
5. 逐段 TTS 生成 (seg_X.wav)
   ↓
6. 时间轴合成 (dubbed.wav)
   ↓
7. 音视频混流 (dubbed.mp4)
   ↓
8. 生成 SRT 字幕
```

## 核心数据结构

### Segment

```typescript
type Segment = {
  id: number;
  start: number;      // 开始时间（秒）
  end: number;        // 结束时间（秒）
  text?: string;      // ASR 原文
  src_text?: string;  // 源语言文本
  tgt_text?: string;  // 目标语言文本
};
```

## 服务说明

### ASR 服务（腾讯云语音识别）

已实现腾讯云长音频识别服务，支持：
- 中文识别（16k_zh）
- 英文识别（16k_en）
- 自动时间戳分段
- 异步轮询结果

配置文件：[src/services/asr.js](src/services/asr.js)

### 翻译服务（大模型）

已实现基于 OpenAI API 兼容接口的大模型翻译，支持：
- OpenAI GPT-4/GPT-3.5
- Azure OpenAI
- 通义千问（阿里云）
- 智谱AI GLM
- DeepSeek

配置文件：[src/services/mt.js](src/services/mt.js)

### TTS 服务（Minimax）

已实现 Minimax 语音合成服务，支持：
- 多种音色选择（male-qn-qingse, female-shaonv 等）
- 自动 MP3 转 WAV 格式
- 16kHz 采样率输出

配置文件：[src/services/tts.js](src/services/tts.js)

**可用的语音 ID：**
- `default_voice`: 男声-青涩
- `zh-female`: 女声-少女
- `zh-male`: 男声-青涩
- `en-female`: 女声-御姐
- `en-male`: 男声-精英

## 使用示例

```bash
# 基本示例（中文翻译成英文）
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@video.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en"

# 指定语音
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@video.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en" \
  -F "voice_id=en-female"
```

## 许可证

MIT License - 详见 [LICENSE](LICENSE) 文件

## 作者

chico

## 贡献

欢迎提交 Issue 和 Pull Request！
