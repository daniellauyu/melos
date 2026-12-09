import sharp from 'sharp';
import { optimize } from 'svgo';
import { BRAND_LIMITS, type BRAND_TYPES, type BrandKind } from '../schema/branding';

export class BrandImageError extends Error {}

type Extension = keyof typeof BRAND_TYPES;

const shapeElements = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask',
]);
const shapeAttrs = new Set(`xmlns viewBox width height x y x1 x2 y1 y2 rx ry cx cy r fx fy fr d points
  version preserveAspectRatio transform fill fill-rule fill-opacity stroke stroke-width stroke-linecap
  stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity opacity
  gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity clip-path clip-rule
  clipPathUnits mask maskUnits maskContentUnits vector-effect id role aria-labelledby aria-hidden`.split(/\s+/u));
const paintAttrs = new Set(['fill', 'stroke', 'stop-color', 'mask', 'clip-path']);
const paint = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d.%, /+-]+\)|url\(#[\w.-]+\))$/iu;
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgLength(value?: string) {
  return value && /^(?:\d+(?:\.\d*)?|\.\d+)(?:px)?$/u.test(value)
    ? Number.parseFloat(value) : undefined;
}

function safeSvg(text: string) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(text)) throw new BrandImageError('SVG 不支持文档类型或实体声明。');
  let size: { width: number; height: number } | undefined;
  let elements = 0;
  const result = optimize(text, { plugins: [{
    name: 'validate-brand-svg',
    fn: () => ({
      root: {
        enter(root) {
          const children = root.children.filter((child) => child.type === 'element');
          if (children.length !== 1 || children[0]?.name !== 'svg') throw new BrandImageError('请上传完整的 SVG 图片。');
          const attrs = children[0].attributes;
          if (attrs.xmlns !== SVG_NS) throw new BrandImageError('SVG 缺少标准命名空间。');
          const view = attrs.viewBox?.trim().split(/[\s,]+/u).map(Number);
          if (view && (view.length !== 4 || view.some((part) => !Number.isFinite(part)) || view[2]! <= 0 || view[3]! <= 0)) {
            throw new BrandImageError('SVG 的 viewBox 尺寸无效。');
          }
          const width = svgLength(attrs.width) ?? view?.[2];
          const height = svgLength(attrs.height) ?? view?.[3];
          if (!width || !height) throw new BrandImageError('SVG 需要有效的尺寸或 viewBox。');
          size = { width, height };
        },
      },
      instruction: { enter(node) { if (node.name.toLowerCase() !== 'xml') throw new BrandImageError('SVG 不能引用外部资源。'); } },
      element: {
        enter(node) {
          elements += 1;
          if (elements > 3500 || !shapeElements.has(node.name)) throw new BrandImageError('SVG 仅支持独立的静态矢量图形。');
          for (const [key, value] of Object.entries(node.attributes)) {
            if (!shapeAttrs.has(key) || (key === 'xmlns' && value !== SVG_NS) ||
              (paintAttrs.has(key) && !paint.test(value.trim()))) {
              throw new BrandImageError('SVG 含有不支持的属性或外部引用。请导出为纯 SVG，或改用 PNG。');
            }
          }
        },
      },
    }),
  }, 'removeXMLProcInst', 'removeComments'] });
  if (!size) throw new BrandImageError('SVG 尺寸无效。');
  return { ...size, bytes: Buffer.from(result.data), extension: 'svg' as const };
}

function readIcon(input: Buffer) {
  const count = input.readUInt16LE(4);
  const headerEnd = 6 + count * 16;
  if (!count || count > 32 || headerEnd > input.length) throw new BrandImageError('ICO 文件无效。');
  let size = 0;
  for (let i = 0; i < count; i++) {
    const index = 6 + 16 * i;
    const width = input[index]! || 256;
    const height = input[index + 1]! || 256;
    const length = input.readUInt32LE(index + 8);
    const offset = input.readUInt32LE(index + 12);
    if (width !== height || offset < headerEnd || length < 24 || offset + length > input.length) {
      throw new BrandImageError('ICO 至少需要一个有效的正方形图标。');
    }
    const data = input.subarray(offset, offset + length);
    const png = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const dib = [40, 52, 56, 108, 124].includes(data.readUInt32LE(0));
    const actualWidth = png ? data.readUInt32BE(16) : dib ? data.readInt32LE(4) : 0;
    const actualHeight = png ? data.readUInt32BE(20) : dib ? data.readInt32LE(8) / 2 : 0;
    if (actualWidth !== width || actualHeight !== height) throw new BrandImageError('ICO 内嵌图标的尺寸无效。');
    size = Math.max(size, width);
  }
  return { bytes: input, extension: 'ico' as const, width: size, height: size };
}

export async function prepareBrandImage(input: Buffer, kind: BrandKind) {
  const limit = BRAND_LIMITS[kind];
  if (!input.length || input.length > limit.bytes) throw new BrandImageError(`${limit.label} 的文件不能超过 ${limit.bytes / 1024} KB。`);
  let image: { bytes: Buffer; extension: Extension; width: number; height: number };
  try {
    const first = input.subarray(0, 128).toString('utf8').trimStart();
    if (first.startsWith('<')) {
      image = safeSvg(new TextDecoder('utf-8', { fatal: true }).decode(input));
    } else if (input.length >= 6 && input.readUInt32LE(0) === 0x10000) {
      if (!limit.square) throw new BrandImageError('ICO 仅可用于 Favicon。');
      image = readIcon(input);
    } else {
      const metadata = await sharp(input, { limitInputPixels: limit.width * limit.height }).metadata();
      const formats: Partial<Record<string, Extension>> = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', heif: 'avif' };
      const extension = formats[metadata.format];
      if (!extension || (metadata.format === 'heif' && metadata.compression !== 'av1')) throw new Error();
      const rotate = metadata.orientation !== undefined && metadata.orientation >= 5;
      const height = metadata.pageHeight ?? metadata.height;
      image = { bytes: input, extension, width: rotate ? height : metadata.width, height: rotate ? metadata.width : height };
    }
  } catch (error) {
    if (error instanceof BrandImageError) throw error;
    throw new BrandImageError('请上传有效的 SVG、PNG、JPEG、GIF、WebP 或 AVIF 图片。');
  }
  if (!Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
    throw new BrandImageError(`${limit.label} 的图片尺寸无效。`);
  }
  if (image.width > limit.width || image.height > limit.height || (limit.square && image.width !== image.height)) {
    throw new BrandImageError(`${limit.label} 最大为 ${limit.width} × ${limit.height}${limit.square ? '，且必须为正方形' : ''}。`);
  }
  if (image.bytes.length > limit.bytes) throw new BrandImageError('处理后的图片超过文件大小限制。');
  return image;
}
