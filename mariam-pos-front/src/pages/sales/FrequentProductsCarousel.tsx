import React, { useCallback, useEffect, useRef, useState } from "react";
import { IoChevronBack, IoChevronForward } from "react-icons/io5";
import { getFrequentProducts } from "../../api/products";
import type { Product } from "../../types";
import "../../styles/pages/sales/frequentProductsCarousel.css";

interface FrequentProductsCarouselProps {
  /** Called with the tapped product; the sales screen runs its normal add flow. */
  onSelectProduct: (product: Product) => void;
}

/**
 * Quick-access strip with the products flagged as "frequent". Name-only cards,
 * horizontal scroll with arrows. Renders nothing when there are none (or if the
 * request fails), so it never takes space from the sales list for no reason.
 */
const FrequentProductsCarousel: React.FC<FrequentProductsCarouselProps> = ({
  onSelectProduct,
}) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    getFrequentProducts()
      .then((data) => {
        if (!cancelled) setProducts(data);
      })
      .catch((err) => {
        // Non-critical: the sales screen works without the carousel.
        console.error("Error cargando productos frecuentes:", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateArrows = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    setCanScrollPrev(track.scrollLeft > 1);
    setCanScrollNext(track.scrollLeft + track.clientWidth < track.scrollWidth - 1);
  }, []);

  const scheduleUpdate = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      updateArrows();
    });
  }, [updateArrows]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    updateArrows();
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(track);
    return () => {
      observer.disconnect();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [products, updateArrows, scheduleUpdate]);

  const scrollByPage = (direction: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: "smooth" });
  };

  if (products.length === 0) return null;

  return (
    <section className="fpc" aria-label="Productos frecuentes">
      <div className="fpc-header">
        <span className="fpc-title">Productos más frecuentes</span>
      </div>
      <div className="fpc-body">
        <button
          type="button"
          className="fpc-arrow"
          onClick={() => scrollByPage(-1)}
          disabled={!canScrollPrev}
          aria-label="Anterior"
          tabIndex={-1}
        >
          <IoChevronBack />
        </button>
        <div className="fpc-track" ref={trackRef} onScroll={scheduleUpdate}>
          {products.map((p) => (
            <button
              key={p.id}
              type="button"
              className="fpc-card"
              onClick={() => onSelectProduct(p)}
              title={p.name}
            >
              <span className="fpc-card-name">{p.name}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="fpc-arrow"
          onClick={() => scrollByPage(1)}
          disabled={!canScrollNext}
          aria-label="Siguiente"
          tabIndex={-1}
        >
          <IoChevronForward />
        </button>
      </div>
    </section>
  );
};

export default FrequentProductsCarousel;
