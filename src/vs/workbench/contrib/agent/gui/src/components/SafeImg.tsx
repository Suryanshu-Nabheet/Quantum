import React, { useEffect, useState } from "react";

interface SafeImg {
  src: string;
  height?: string;
  width?: string;
  className?: string;
  fallback: React.ReactNode;
}

/**
 * Bounded data-URL cache. Previously every fetched image was stored in
 * localStorage forever (unbounded growth toward the storage quota, after
 * which setItem throws). An index key tracks insertion order; only the
 * newest entries are retained, and quota failures degrade to uncached
 * display instead of throwing.
 */
const SAFE_IMG_INDEX_KEY = "quantum-safeimg-index";
const SAFE_IMG_MAX_ENTRIES = 20;

function cacheImageDataUrl(src: string, dataUrl: string): void {
  try {
    let index: string[] = [];
    try {
      const raw = localStorage.getItem(SAFE_IMG_INDEX_KEY);
      index = raw ? (JSON.parse(raw) as string[]) : [];
      if (!Array.isArray(index)) {
        index = [];
      }
    } catch {
      index = [];
    }
    index = index.filter((entry) => entry !== src);
    index.push(src);
    while (index.length > SAFE_IMG_MAX_ENTRIES) {
      const evicted = index.shift();
      if (evicted) {
        localStorage.removeItem(evicted);
      }
    }
    localStorage.setItem(SAFE_IMG_INDEX_KEY, JSON.stringify(index));
    localStorage.setItem(src, dataUrl);
  } catch {
    // Quota or unavailable storage: display still works via state.
  }
}

const SafeImg: React.FC<SafeImg> = ({
  src,
  height,
  width,
  className,
  fallback,
}) => {
  const [hasError, setHasError] = useState(false);

  const [cachedSrc, setCachedSrc] = useState<string | null>(null);

  useEffect(() => {
    const cachedImage = localStorage.getItem(src);
    if (cachedImage) {
      console.log("Using cached image");
      setCachedSrc(cachedImage);
    } else {
      fetch(src)
        .then((response) => response.blob())
        .then((blob) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const result = reader.result as string;
            // data: sources need no caching (they already are the payload).
            if (!src.startsWith("data:")) {
              cacheImageDataUrl(src, result);
            }
            setCachedSrc(result);
          };
          reader.readAsDataURL(blob);
        })
        .catch((error) => {
          // console.error("Error fetching image:", error);
        });
    }
  }, [src]);

  const handleError = () => {
    setHasError(true);
    setCachedSrc(null);
  };

  return (
    <>
      {!hasError ? (
        <img
          src={cachedSrc || src}
          height={height}
          width={width}
          className={className}
          alt=""
          onError={handleError}
        />
      ) : (
        fallback
      )}
    </>
  );
};

export default SafeImg;
