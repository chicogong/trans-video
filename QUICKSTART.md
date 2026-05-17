# Trans-Video 快速开始指南

## 📋 前置要求

- Node.js >= 18.0.0
- npm 或 yarn
- 腾讯云账号（用于 ASR 服务）
- 大模型 API Key（OpenAI/通义千问/智谱AI/DeepSeek 等）
- Minimax 账号（用于 TTS 服务）

## 🚀 5分钟快速部署

### 步骤 1：克隆项目

```bash
git clone <your-repo-url>
cd trans-video
```

### 步骤 2：安装依赖

```bash
npm install
```

### 步骤 3：配置环境变量

```bash
# 复制环境变量模板
cp .env.example .env

# 编辑 .env 文件
nano .env  # 或使用你喜欢的编辑器
```

**必填配置：**

```env
# 腾讯云 ASR
TENCENT_SECRET_ID=AKIDxxxxxxxxxxxxx
TENCENT_SECRET_KEY=xxxxxxxxxxxxxxxx

# 大模型翻译
LLM_API_KEY=sk-xxxxxxxxxxxxxxxx
LLM_API_BASE=https://api.openai.com/v1
LLM_MODEL=gpt-4

# Minimax TTS
MINIMAX_API_KEY=xxxxxxxxxxxxxxxx
MINIMAX_GROUP_ID=xxxxxxxxxxxxxxxx
```

### 步骤 4：启动服务

```bash
npm start
```

服务将在 `http://localhost:3000` 启动。

### 步骤 5：打开 Web 界面

浏览器访问 `http://localhost:3000/`，拖入视频、选择语言与音色，点击「开始翻译配音」。
页面会实时展示处理进度，完成后可在线预览并下载结果。

或使用 API（异步任务：上传后返回 `job_id`，再轮询状态）：

```bash
# 1. 创建任务，返回 job_id
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@test.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en"

# 2. 轮询任务状态
curl http://localhost:3000/api/jobs/<job_id>

# 3. 完成后下载结果
curl -O -J http://localhost:3000/api/jobs/<job_id>/download/video
```

## 📖 API 密钥获取指南

### 腾讯云 ASR

1. 访问 [腾讯云控制台](https://console.cloud.tencent.com/)
2. 进入 [访问管理 > API密钥管理](https://console.cloud.tencent.com/cam/capi)
3. 创建密钥，获取 `SecretId` 和 `SecretKey`
4. 开通 [语音识别服务](https://console.cloud.tencent.com/asr)

### 大模型 API

#### OpenAI

1. 访问 [OpenAI Platform](https://platform.openai.com/)
2. 进入 [API Keys](https://platform.openai.com/api-keys)
3. 创建新的 API Key

配置：
```env
LLM_API_KEY=sk-xxxxxxxxxxxxxxxx
LLM_API_BASE=https://api.openai.com/v1
LLM_MODEL=gpt-4
```

#### 通义千问（阿里云）

1. 访问 [通义千问控制台](https://dashscope.console.aliyun.com/)
2. 进入 [API-KEY 管理](https://dashscope.console.aliyun.com/apiKey)
3. 创建 API Key

配置：
```env
LLM_API_KEY=sk-xxxxxxxxxxxxxxxx
LLM_API_BASE=https://dashscope.aliyuncs.com/compatible-mode/v1
LLM_MODEL=qwen-max
```

#### 智谱AI

1. 访问 [智谱AI开放平台](https://open.bigmodel.cn/)
2. 进入 [API Keys](https://open.bigmodel.cn/usercenter/apikeys)
3. 创建 API Key

配置：
```env
LLM_API_KEY=xxxxxxxxxxxxxxxx
LLM_API_BASE=https://open.bigmodel.cn/api/paas/v4
LLM_MODEL=glm-4
```

#### DeepSeek

1. 访问 [DeepSeek Platform](https://platform.deepseek.com/)
2. 进入 [API Keys](https://platform.deepseek.com/api_keys)
3. 创建 API Key

配置：
```env
LLM_API_KEY=sk-xxxxxxxxxxxxxxxx
LLM_API_BASE=https://api.deepseek.com/v1
LLM_MODEL=deepseek-chat
```

### Minimax TTS

1. 访问 [Minimax 开放平台](https://www.minimaxi.com/)
2. 注册并登录
3. 进入 [用户中心 > 基本信息](https://www.minimaxi.com/user-center/basic-information)
4. 获取 `API Key` 和 `Group ID`

## 🎯 使用示例

### 示例 1：中文视频翻译成英文

```bash
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@chinese_video.mp4" \
  -F "source_lang=zh" \
  -F "target_lang=en" \
  -F "voice_id=en-female"
```

### 示例 2：英文视频翻译成中文

```bash
curl -X POST http://localhost:3000/api/translate-video \
  -F "file=@english_video.mp4" \
  -F "source_lang=en" \
  -F "target_lang=zh" \
  -F "voice_id=zh-female"
```

### 示例 3：查看健康状态

```bash
curl http://localhost:3000/health
```

## 📁 输出文件

每个任务的文件保存在 `jobs/{job_id}/` 目录下：

```
jobs/1779002087120-s6p8if/
├── job.json               # 任务状态与元数据
├── input.mp4              # 原始视频
├── audio_16k.wav          # 提取的音频
├── tts_seg_1.wav          # TTS 音频片段
├── tts_seg_2.wav
├── ...
├── dubbed.wav             # 合成的完整音轨
├── dubbed.mp4             # 最终输出视频
└── subtitle_en.srt        # 字幕文件
```

## ⚙️ 配置选项

### 语言代码

- `zh`: 中文
- `en`: 英文
- `ja`: 日文
- `ko`: 韩文
- `fr`: 法文
- `de`: 德文
- `es`: 西班牙文
- `ru`: 俄文

### 语音 ID（Minimax TTS）

- `default_voice`: 男声-青涩
- `zh-female`: 女声-少女
- `zh-male`: 男声-青涩
- `en-female`: 女声-御姐
- `en-male`: 男声-精英

## 🐛 常见问题

### 1. 腾讯云 ASR 报错 "InvalidParameter"

**原因**：音频文件格式不支持或文件过大

**解决**：
- 确保视频文件包含音频轨道
- 视频时长建议不超过 5 分钟（首次测试）
- 检查 SecretId 和 SecretKey 是否正确

### 2. 大模型翻译超时

**原因**：模型响应慢或网络问题

**解决**：
- 增加超时时间（修改 `src/services/mt.js` 中的 `timeout`）
- 切换到更快的模型（如 `gpt-3.5-turbo`）
- 检查网络连接和 API 配额

### 3. Minimax TTS 返回 401

**原因**：API Key 或 Group ID 错误

**解决**：
- 检查 `.env` 文件中的配置
- 确认 API Key 和 Group ID 对应同一个账号
- 检查账号余额

### 4. ffmpeg 找不到

**原因**：ffmpeg-static 安装失败

**解决**：
```bash
npm install ffmpeg-static --force
```

## 📊 性能优化建议

1. **使用更快的模型**：翻译使用 `gpt-3.5-turbo` / `qwen-turbo` 等更快的模型
2. **调整并发**：TTS 并行合成已内置，可通过 `config.minimax.concurrency` 调整并发数
3. **调整翻译批大小**：通过 `config.llm.batchSize` 控制每批翻译合并的片段数
4. **使用 COS 存储**：将文件上传到腾讯云 COS，减少服务器存储压力
5. **添加缓存**：对相同内容的翻译结果进行缓存

## 📞 技术支持

- 查看完整文档：[README.md](README.md)
- 技术设计文档：[DESIGN.md](DESIGN.md)
- 提交 Issue：GitHub Issues

## 📝 下一步

- [ ] 接入实际的视频文件进行测试
- [ ] 根据需要调整语音参数（语速、音量等）
- [ ] 部署到生产环境
- [ ] 配置域名和 HTTPS
- [ ] 添加用户认证和权限管理

祝你使用愉快！
