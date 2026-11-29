# 夜光表盘涂布预览系统 (Lume Dial Studio)

浏览器端的夜光表盘涂布工艺预览与质检系统。TypeScript + WebGPU，**余辉衰减与渲染全部在 GPU 上计算**，工艺数据存 IndexedDB。

## 核心设计：数值一致性

所有亮度物理只写一份真值，六个页面与 GPU 共享同一套公式：

- `src/core/physics.ts` —— 唯一真值源（纯 TS，纯函数，无 DOM）
- `src/gpu/wgsl/physics.wgsl.ts` —— WGSL 逐函数镜像，哈希噪声与 TS 位级对应
- `src/gpu/parity.ts` —— GPU compute ↔ CPU 参考实现逐字段对拍（质检页可一键运行）
- 所有页面只从 `src/state/store.ts` 的共享上下文取参数，杜绝各页各算

亮度链路（任一页面、任一时刻同一条链）：

```
L(t) = baseLuminance × coatingFactor × localThicknessFactor × chargeFraction × decayFraction(t)
```

| 环节 | 模型 |
|---|---|
| 余辉衰减 | 双指数 `f(t)=w1·e^(−t/τ1)+w2·e^(−t/τ2)` |
| 涂布系数 | `层数 n × 厚度饱和效率 g(d)`，多层薄涂优于等总厚单层（自吸收） |
| 局部厚度 | 边缘堆积（径向 smoothstep）+ 厚薄不匀（确定性 value-noise，CV 控制） |
| 充能 | `q=1−e^(−e·E·t/Lsat)`，阳光/台灯/闪光灯光谱效能不同 |
| 暗适应 | 灵敏度 1→18×（τ=8min）+ Purkinje 蓝灰漂移 |
| 显示 | 保色相指数色调映射，避免高亮削白 |
| 质检 | 判读时刻块内噪声场最差点亮度 ≥ 阈值 |

## 六个页面

1. **表盘设计** —— SVG 导入（`data-lume="marker|numeral|hand"`），刻度/数字/指针夜光块分组管理，纹理（日内瓦纹/太阳纹）与表镜（蓝宝石/AR 镀膜）配置
2. **夜光粉库** —— 颜色/粒径/初始亮度/双指数衰减参数，多粉衰减曲线对比
3. **涂布工艺** —— 层数、单层厚度、边缘堆积、CV 不匀；厚度饱和曲线 + 块内厚度热力图（与渲染同一噪声场）
4. **充能衰减** —— 光源/照度/时间，三光源充能对比 + 关灯后衰减时间线
5. **暗处预览** —— 0/10min/1h/8h 时刻、暗适应、辉光、表针、拖拽旋转
6. **质检** —— 8h 可读性判定、不合格块红框、GPU↔CPU 对拍、JSON/文本报告导出

种子数据：潜水表（BGW9）、正装表（蓝光）、飞行表（C3）三款表盘 + 四种夜光粉（含快衰减 ZnS 作质检对照）。

## 性能

夜光块单次实例化绘制 + 全屏底纹 + 可分离高斯辉光 + 合成，共 5 个 pass；无逐块 draw call。DPR 上限 1.5，1080p 旋转目标 ≥50 FPS（HUD 实时显示）。

## 命令

```bash
npm install
npm run dev        # 开发
npm test           # 21 个单元测试(物理/颜色/种子/SVG/质检)
npm run build      # 类型检查 + 生产构建
npm run typecheck
```

## WebGPU 自检（需要支持 WebGPU 的 Chrome/Edge）

`gpu-selftest.html` 编译全部 shader、各时刻渲染一帧、执行 GPU↔CPU 对拍。无头方式：

```bash
npm run dev &
# Chrome --headless=new --enable-unsafe-swiftshader --remote-debugging-port=9222
node scripts/gpu-selftest.mjs http://127.0.0.1:9222 http://localhost:5173/gpu-selftest.html out.png
node scripts/app-smoke.mjs   http://127.0.0.1:9222 http://localhost:5173   # 六页面冒烟
```

## 目录

```
src/core/   物理真值、颜色、SVG 导入、类型、种子数据
src/db/     IndexedDB 仓储与播种
src/state/  跨页共享选择上下文
src/gpu/    设备、渲染器、WGSL、GPU↔CPU 对拍
src/pages/  六个页面
src/ui/     路由、DOM 工具、图表、共享画布
tests/      vitest
scripts/    无头自检驱动
```
