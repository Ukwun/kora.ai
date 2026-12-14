"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

export default function BrandIntro() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setVisible(false), reducedMotion ? 320 : 2920);

    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="kora-intro" aria-hidden="true">
      <div className="kora-intro-glow" />
      <div className="kora-intro-stage">
        <div className="kora-intro-emblem-wrap">
          <span className="kora-intro-orbit kora-intro-orbit-one" />
          <span className="kora-intro-orbit kora-intro-orbit-two" />
          <span className="kora-intro-core-glow" />
          <Image
            className="kora-intro-emblem"
            src="/brand/kora-emblem.png"
            alt=""
            width={768}
            height={768}
            loading="eager"
            fetchPriority="high"
          />
        </div>
        <p className="kora-intro-wordmark">KORA</p>
        <p className="kora-intro-tagline">SEE THE WHOLE PICTURE</p>
      </div>
      <div className="kora-intro-caption">
        <span>BUSINESS OPERATING SYSTEM</span>
        <span>ONE CLEARER VIEW</span>
      </div>
    </div>
  );
}
