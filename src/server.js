/**
 * Trans-Video 服务入口
 *
 * 提供视频翻译配音的 HTTP 服务：
 * - 静态托管 public/ 下的 Web UI
 * - 异步任务 API 挂载在 /api 下
 * - 健康检查、请求日志、CORS、404 与全局错误处理
 *
 * 当本文件被直接运行时启动 HTTP 服务并注册进程信号处理；
 * 被 require 时仅导出 app，便于测试。
 *
 * @author chico
 */

// 加载环境变量
require('dotenv').config();

const express = require('express');
const config = require('./config');
const translateRouter = require('./routes/translate');

const app = express();

// ==================== 中间件配置 ====================

// JSON 解析中间件
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// 请求日志中间件
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// CORS 中间件（如果需要跨域）
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// 静态资源托管：/ 默认返回 public/index.html。
// 注意：此处的 /api/* 不会被静态中间件命中（public 下没有同名文件），
// 因此仍会继续走下方的 /api 路由；未匹配的请求最终落到 404 处理。
app.use(express.static(config.upload.publicDir));

// ==================== 路由配置 ====================

// 健康检查接口
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'trans-video',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// API 路由
app.use('/api', translateRouter);

// 404 处理（必须放在所有路由之后）
app.use((req, res) => {
  res.status(404).json({
    status: 'error',
    message: 'Endpoint not found',
  });
});

// 全局错误处理
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[Error]', err);
  res.status(500).json({
    status: 'error',
    message: err.message || 'Internal server error',
  });
});

// ==================== 服务启动 ====================

/**
 * 启动 HTTP 服务并注册优雅关闭与进程异常处理
 *
 * @returns {import('http').Server} - HTTP server 实例
 */
function startServer() {
  const PORT = config.server.port;

  const server = app.listen(PORT, () => {
    console.log('='.repeat(60));
    console.log('Trans-Video Service Started');
    console.log(`Time: ${new Date().toISOString()}`);
    console.log(`Port: ${PORT}`);
    console.log(`Health: http://localhost:${PORT}/health`);
    console.log(`Web UI: http://localhost:${PORT}/`);
    console.log(`API: POST http://localhost:${PORT}/api/translate-video`);
    console.log('='.repeat(60));
  });

  // ==================== 优雅关闭 ====================

  const gracefulShutdown = (signal) => {
    console.log(`\n[${signal}] Shutting down gracefully...`);

    server.close(() => {
      console.log('HTTP server closed');
      process.exit(0);
    });

    // 如果 10 秒后还没关闭，强制退出
    setTimeout(() => {
      console.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  // 未捕获的异常处理
  process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
    process.exit(1);
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
    process.exit(1);
  });

  return server;
}

// 仅在被直接运行时启动服务；被 require 时只导出 app（便于测试）
if (require.main === module) {
  startServer();
}

// ==================== 导出 ====================

module.exports = app;
