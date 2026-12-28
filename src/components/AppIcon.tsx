import { useState } from 'react';

interface AppIconProps {
  size?: number;
  alt?: string;
}

export function AppIcon({ size = 36, alt = 'Insignia oficial GestiaRH' }: AppIconProps) {
  const [fallback, setFallback] = useState(false);

  return (
    <img
      src={fallback ? '/icon.svg' : '/gestiarh-icon.svg'}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFallback(true)}
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        borderRadius: '22%',
        objectFit: 'cover',
        objectPosition: 'center',
        flexShrink: 0,
        display: 'block',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.22)',
      }}
    />
  );
}
