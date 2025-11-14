# Trans-Video 代码规范

本文档说明项目的代码规范和最佳实践。

## 📁 项目结构

```
trans-video/
├── src/
│   ├── server.js              # 服务入口（已优化）
│   ├── config/
│   │   └── index.js           # 统一配置管理
│   ├── routes/
│   │   └── translate.js       # API 路由（已优化）
│   ├── services/
│   │   ├── pipeline.js        # 核心流水线
│   │   ├── ffmpeg.js          # 音视频处理
│   │   ├── asr.js             # 腾讯云 ASR
│   │   ├── mt.js              # 大模型翻译
│   │   └── tts.js             # Minimax TTS
│   └── utils/
│       └── srt.js             # SRT 字幕生成
├── .prettierrc                # 代码格式化配置
├── .eslintrc.js               # 代码检查配置
└── ...
```

## 🎨 代码风格

### Prettier 配置

项目使用 Prettier 进行代码格式化：

- **分号**: 使用分号
- **引号**: 单引号
- **尾逗号**: ES5 风格
- **缩进**: 2 空格
- **每行最大字符**: 100

**格式化命令**：
```bash
npm run format        # 格式化所有代码
npm run format:check  # 检查代码格式
```

### ESLint 配置

项目使用 ESLint 进行代码质量检查：

- 基于 `eslint:recommended` 规则
- 允许 console 输出
- 警告未使用变量
- 强制使用 const/let，禁止 var

**检查命令**：
```bash
npm run lint          # 检查代码问题
npm run lint:fix      # 自动修复代码问题
```

## 📝 编码规范

### 1. 文件组织

每个文件应该按照以下顺序组织：

```javascript
// 1. 依赖导入
const express = require('express');
const config = require('../config');

// 2. 常量定义
const MAX_SIZE = 1024;
const DEFAULT_VALUE = 'default';

// 3. 辅助函数
function helper() {
  // ...
}

// 4. 主要功能
function mainFunction() {
  // ...
}

// 5. 导出
module.exports = { mainFunction };
```

### 2. 命名规范

- **变量和函数**: camelCase
  ```javascript
  const userName = 'John';
  function getUserName() { }
  ```

- **常量**: UPPER_SNAKE_CASE
  ```javascript
  const MAX_FILE_SIZE = 500 * 1024 * 1024;
  const API_ENDPOINT = 'https://api.example.com';
  ```

- **类**: PascalCase
  ```javascript
  class VideoProcessor { }
  ```

- **私有变量**: 以下划线开头
  ```javascript
  const _privateVar = 'secret';
  ```

### 3. 注释规范

#### 文件头注释

```javascript
/**
 * 文件功能简述
 *
 * 详细说明（可选）
 *
 * @author chico
 * @date 2024-01-01
 */
```

#### 函数注释

```javascript
/**
 * 函数功能简述
 *
 * @param {string} param1 - 参数1说明
 * @param {number} param2 - 参数2说明
 * @returns {Promise<Object>} - 返回值说明
 * @throws {Error} - 可能抛出的错误
 */
async function doSomething(param1, param2) {
  // ...
}
```

#### 代码块注释

使用分隔线注释标注代码块：

```javascript
// ==================== 初始化配置 ====================

const config = loadConfig();

// ==================== 处理逻辑 ====================

const result = await process(data);
```

### 4. 错误处理

#### 统一错误格式

```javascript
try {
  await doSomething();
} catch (err) {
  console.error('[Module] Operation failed:', err.message);
  throw new Error(`Failed to do something: ${err.message}`);
}
```

#### API 错误响应

```javascript
res.status(400).json({
  status: 'error',
  message: 'Invalid parameters',
  code: 'INVALID_PARAMS',
  errors: ['source_lang is required']
});
```

### 5. 日志规范

使用统一的日志格式：

```javascript
// 信息日志
console.log('[Module] Operation completed');

// 警告日志
console.warn('[Module] Deprecated feature used');

// 错误日志
console.error('[Module] Operation failed:', err);

// 调试日志（带详细信息）
console.log(`[Module] Processing ${count} items...`);
```

### 6. 异步处理

优先使用 async/await：

```javascript
// ✅ 推荐
async function processVideo(path) {
  const audio = await extractAudio(path);
  const segments = await transcribe(audio);
  return segments;
}

// ❌ 不推荐
function processVideo(path) {
  return extractAudio(path)
    .then(audio => transcribe(audio))
    .then(segments => segments);
}
```

### 7. 配置管理

所有配置统一放在 `src/config/index.js`：

```javascript
// ✅ 推荐
const config = require('../config');
const maxSize = config.upload.maxFileSize;

// ❌ 不推荐
const maxSize = process.env.MAX_FILE_SIZE || 500000000;
```

## 🔧 开发工具推荐

### VSCode 扩展

- **ESLint**: 实时代码检查
- **Prettier**: 自动代码格式化
- **Error Lens**: 行内显示错误
- **Path Intellisense**: 路径自动补全

### VSCode 设置

在 `.vscode/settings.json` 中添加：

```json
{
  "editor.formatOnSave": true,
  "editor.defaultFormatter": "esbenp.prettier-vscode",
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": true
  }
}
```

## 📚 最佳实践

### 1. 参数验证

```javascript
function processData(data) {
  // 参数验证
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid data parameter');
  }

  // 处理逻辑
  // ...
}
```

### 2. 资源清理

```javascript
async function processFile(path) {
  let tempFile = null;

  try {
    tempFile = await createTempFile();
    // 处理逻辑
    return result;
  } finally {
    // 确保清理临时文件
    if (tempFile && fs.existsSync(tempFile)) {
      fs.unlinkSync(tempFile);
    }
  }
}
```

### 3. 常量提取

```javascript
// ✅ 推荐
const HTTP_STATUS = {
  OK: 200,
  BAD_REQUEST: 400,
  INTERNAL_ERROR: 500
};

res.status(HTTP_STATUS.BAD_REQUEST).json({ error: 'Invalid request' });

// ❌ 不推荐
res.status(400).json({ error: 'Invalid request' });
```

### 4. 函数职责单一

```javascript
// ✅ 推荐：职责单一
async function extractAudio(videoPath) {
  // 只负责提取音频
}

async function transcribeAudio(audioPath) {
  // 只负责转录
}

// ❌ 不推荐：职责混杂
async function extractAndTranscribe(videoPath) {
  // 同时做提取和转录
}
```

## 🚀 提交前检查清单

在提交代码前，请确保：

- [ ] 代码已通过 ESLint 检查：`npm run lint`
- [ ] 代码已格式化：`npm run format`
- [ ] 添加了必要的注释
- [ ] 更新了相关文档
- [ ] 测试了主要功能

## 📖 参考资料

- [JavaScript Standard Style](https://standardjs.com/)
- [Airbnb JavaScript Style Guide](https://github.com/airbnb/javascript)
- [Clean Code JavaScript](https://github.com/ryanmcdermott/clean-code-javascript)
