// 加载环境变量
require('dotenv').config();

const express = require('express');
const translateRouter = require('./routes/translate');

const app = express();

// 中间件
app.use(express.json());

// 路由
app.use('/api', translateRouter);

// 健康检查
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'trans-video' });
});

// 启动服务
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Trans-Video service running at http://localhost:${PORT}`);
  console.log(`API endpoint: POST http://localhost:${PORT}/api/translate-video`);
});
