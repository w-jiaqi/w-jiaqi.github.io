# Liquid Glass Studio renderer

`liquid-glass-renderer.js` adapts [iyinchao/liquid-glass-studio](https://github.com/iyinchao/liquid-glass-studio) at revision `36e8ef2e512886605c488ad760f1899b909b64ee` for this static website. The upstream MIT license is reproduced in `LIQUID-GLASS-STUDIO-LICENSE.txt`.

The optical rendering comes from the upstream [final WebGL shader](https://github.com/iyinchao/liquid-glass-studio/blob/36e8ef2e512886605c488ad760f1899b909b64ee/src/shaders/fragment-main.glsl), [signed-distance functions](https://github.com/iyinchao/liquid-glass-studio/blob/36e8ef2e512886605c488ad760f1899b909b64ee/src/shaders/lib/sdf.glsl), [math helpers](https://github.com/iyinchao/liquid-glass-studio/blob/36e8ef2e512886605c488ad760f1899b909b64ee/src/shaders/lib/math.glsl), and [color conversion functions](https://github.com/iyinchao/liquid-glass-studio/blob/36e8ef2e512886605c488ad760f1899b909b64ee/src/shaders/lib/color.glsl). The color library derives from [Adam Lastowka's GLSL-Color-Functions](https://github.com/Rachmanin0xFF/GLSL-Color-Functions); its MIT license is reproduced in `GLSL-COLOR-LICENSE.txt`.

The implementation preserves the final shader's Snell refraction profile, separate RGB sampling, LCH Fresnel reflection, directional glare, and contour-based dark rim. This is an adaptation of that open-source reference, not Apple's proprietary renderer.

Local adaptations:

- A classic script embeds the shader strings and exposes `window.LiquidGlassStudio.createRenderer(canvas)`. No framework, network requests, module loader, or build step is required, including when `index.html` is opened through `file://`.
- The caller provides an opaque Canvas2D texture of the contact bar. The renderer uses this one sharp texture for both upstream background samplers; the separate demo background and blur passes are omitted.
- Pixels outside the glass are transparent. Interior pixels replace the source while native HTML links remain underneath, retaining focus, selection, and navigation behavior. Antialiasing follows physical pixels instead of the upstream demo's fixed normalized threshold.
- The final shader outputs premultiplied RGBA and uses a matching WebGL context. Fully transparent pixels are zero in every channel, and highlights are clamped before premultiplication, avoiding [Safari's straight-alpha compositing issue](https://bugs.webkit.org/show_bug.cgi?id=200026).
- The page uses circular capsule corners; the upstream SDF is retained with zero continuous-corner coefficients. The dark-rim contour uses the same perimeter-fraction encoding, sampled directly from circular arcs.
- Refraction offsets retain upstream size cancellation. Only Fresnel/glare intensity is normalized to a 1,000-pixel reference height, preventing a small overlay canvas from multiplying the demo's lighting energy. Negative bases are clamped before fifth powers to avoid undefined GLSL values without changing their intended clamped result.
- Default optical thickness is 10 CSS pixels and distance is 0.016, appropriate to this small contact control (upstream demo defaults: 20 and 0.05). Other material defaults follow upstream. Rendering is synchronous and occurs only when the page requests it; there is no permanent animation loop.

```js
const renderer = LiquidGlassStudio.createRenderer(canvas);
renderer.render({
  source: opaqueCanvas2D,
  width: 400, height: 130, dpr: 2,
  lens: { x: 30, y: 30, width: 150, height: 70, radius: 35 },
  lift: 1,
  optics: { refThickness: 10, refDistance: 0.016 }
});
renderer.destroy();
```

All geometry is in CSS pixels, with a top-left origin. `lift` controls opacity. Optional `optics` keys match `LiquidGlassStudio.defaults`; material factors use normalized values and angles use radians. The renderer returns `null` if WebGL2 is unavailable, throws on shader compilation failure, and returns `false` from `render` if its context is lost. The caller keeps the standard HTML control available in those cases.
