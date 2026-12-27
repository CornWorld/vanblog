/* UPSTREAM: packages/website/components/ImageBox/ResilientImage.tsx@4bb71dc160dc87164648d155e5b2e1217a6c6acc
 * SEAM: 拆出纯函数 resilientImageUtils 供 node --test 直测;ProfileImage 用
 * CSS 变量 --profile-size + @layer components .profile-initial,使 LinkCard 的
 * 响应式 Tailwind 宽高类(w-10 h-10 sm:w-16 sm:h-16)在降级态同样生效。
 * 上游 fix → 对本文件 apply patch。
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ImgHTMLAttributes,
  type ReactNode,
} from "react";
import mediumZoom from "medium-zoom";
import { profileInitial, resolveImageCandidate } from "./resilientImageUtils";

export interface ResilientImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  fallbackSrc?: string;
  fallback: ReactNode;
  zoom?: boolean;
}

// The browser can finish a failed request before React attaches its error handler.
export function ResilientImage({
  src,
  fallbackSrc,
  fallback,
  zoom,
  ...attrs
}: ResilientImageProps) {
  const [failed, setFailed] = useState<string[]>([]);
  const current = resolveImageCandidate([src, fallbackSrc], failed);
  const ref = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const image = ref.current;
    if (!image || !current) return;
    if (image.complete && !image.naturalWidth) {
      setFailed((prev) => (prev.includes(current) ? prev : [...prev, current]));
      return;
    }
    if (zoom) {
      const instance = mediumZoom(image);
      return () => {
        instance.detach();
      };
    }
  }, [current, zoom]);

  if (!current) return <>{fallback}</>;
  return (
    <img
      key={current}
      {...attrs}
      ref={ref}
      src={current}
      onError={() =>
        setFailed((prev) => (prev.includes(current) ? prev : [...prev, current]))
      }
    />
  );
}

export function ProfileImage({
  name,
  size,
  className,
  style,
  ...props
}: Omit<ResilientImageProps, "fallback"> & {
  name: string;
  size: number;
}) {
  const letter = profileInitial(name);
  const fallbackStyle = {
    ...style,
    "--profile-size": `${size}px`,
    "--profile-font-size": `${Math.round(size * 0.4)}px`,
  } as CSSProperties;
  const fallback = (
    <span
      className={`profile-initial ${className || ""}`}
      aria-hidden="true"
      style={fallbackStyle}
    >
      {letter}
    </span>
  );
  return (
    <ResilientImage
      alt=""
      width={size}
      height={size}
      className={className}
      style={style}
      {...props}
      fallback={fallback}
    />
  );
}
