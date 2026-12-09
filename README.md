# AssemblyView

把 CAD 装配嵌进普通网页或 Astro 页面。读者可以拖动旋转、点选零件、用零件树控制显隐，也可以通过导航立方体切换视角，拖动滑块查看爆炸图或切片。每个 `<assembly-view>` 独立加载自己的模型，控件与样式封装在 Shadow DOM 中。

## 查看示例

[`examples/`](examples/) 中包含一个演示页面和两个示例模型：轴承座（gzip 压缩的装配 JSON）和机械臂（带节点层级、多网格零件和默认隐藏零件的 GLB）。页面还演示了动态切换 `src`、`home`，监听 `load`、`error` 事件，以及用 CSS 自定义属性调整样式。

```sh
npm ci
npm run example
```

打开 http://localhost:8000/ 即可查看。该命令直接从 `src/` 打包并启动本地服务，刷新页面即可看到源码修改的效果。示例模型由 [`examples/generate-models.mjs`](examples/generate-models.mjs) 生成，可用 `npm run example:models` 重新生成。

## 在项目中使用

从 GitHub 安装，在宿主项目中保留依赖锁文件以固定版本。

```sh
npm install github:miclle/assembly-view
```

在浏览器端的模块入口引入一次，然后在页面中传入模型地址。以下写法可以直接放进 Astro 组件。

```astro
<script>
  import "@miclle/assembly-view";
</script>

<assembly-view src="/models/assembly.json.gz"></assembly-view>
<assembly-view src="/models/assembly.glb.gz" home="0.75 0.52 1" front="+z"></assembly-view>
```

纯静态 HTML 页面也可以直接使用构建产物。将 `dist/` 的内容复制到站点的 `assets/` 目录，通过 HTTP 提供页面和模型。

```html
<script type="module" src="./assets/assembly-view.js"></script>
<assembly-view src="./models/assembly.glb"></assembly-view>
```

TypeScript 项目引入组件后，可以直接从标签名推断元素类型。加载错误通过 `event.detail` 提供 `Error` 对象。

```ts
import "@miclle/assembly-view";

const viewer = document.querySelector("assembly-view");
viewer?.addEventListener("error", event => console.error(event.detail.message));
```

为导出的 JSON 数据添加类型时，可使用包提供的 `AssemblyJsonGroup[]` 和 `AssemblyJsonPart`。

## 模型与视角

| 输入 | 零件与外观 |
| --- | --- |
| 装配 JSON，可选 gzip | 顶层为分组数组，每组含 `label` 和 `parts`。每个零件含 `label`、整数 RGB 值 `color` 和 `lineColor`、顶点坐标数组 `xyz`、三角形索引 `indices` 和折线数组 `edges`。每条折线由连续的 XYZ 坐标构成；可用空数组省略边线。 |
| 自包含 GLB，可选 gzip | 保留场景层级和材质。在零件节点设置 glTF `extras.part: true`，可让多个网格一起点选和展开。可选的 `extras.label` 和 `extras.visible` 控制名称和初始显隐。没有零件标记时，默认按网格识别。 |

模型以 Y 轴向上。可在元素上配置以下属性。

| 属性 | 默认值 | 含义 |
| --- | --- | --- |
| `src` | 必填 | 模型 URL，相对于页面解析。切换地址时重新加载。 |
| `home` | `1 1.15 -1.4` | 从模型中心指向初始相机的方向。 |
| `front` | `-z` | 前视图所在的方向，可选 `+z` 或 `-z`。 |
| `right` | `+x` | 右视图所在的方向，可选 `+x` 或 `-x`。 |

通过 CSS 自定义属性 `--assembly-height` 和 `--assembly-accent` 设置视口高度和控件强调色。组件在初始化成功后触发 `load`，加载失败时显示错误并触发 `error`，其 `detail` 包含错误对象。浏览器需要支持 WebGL 2，加载原始 gzip 数据时还需要支持 `DecompressionStream`。

爆炸图根据装配位置和当前可见零件计算。工程项目继续维护 CAD 源文件、网页模型导出流程和实际拆装说明。

点击「切片」后，画布右下角显示两个可组合的滑条。纵向滑条从上到下切除（沿模型 Y 轴负方向），横向滑条从左到右切除（沿 `right` 指定的方向）。0% 显示完整模型，100% 全部显示为半透明参考；百分比表示沿该方向推进的距离。被切除的部分保留淡淡的半透明表面与边线，拖动和松开滑条后持续显示，方便对照完整装配。切片方向固定在模型坐标中，旋转视角后保持原位。高亮遵循切片范围，点选会穿过半透明参考部分，选中保留区域的零件。关闭「切片」恢复完整显示，再次打开保留滑条位置，重新加载模型时重置。切片可以与爆炸图同时使用，其范围随展开后的整组零件包围盒更新，半透明参考也跟随零件移动与显隐。切片提供表面裁剪预览，截面保持开放。

## 从源码构建

```sh
npm ci
npm run typecheck
npm run build
```

构建会执行严格类型检查，并生成随包分发的 TypeScript 声明。生成的 `dist/assembly-view.js` 包含 Three.js、查看器控件及样式，可以随站点一起部署。`npm pack` 可生成供其他项目本地安装的包。
