"use client";

// Selo "✓ Salvo às HH:MM" (2.2.0 Fatia 5c), montado no NavBar para
// existir em todas as telas logadas - mesmo padrao do AvisoDesfazer.
// Quem salva nao chama nada: postJson/patchJson disparam o evento
// "wefinance:salvo" (src/lib/salvo.ts decide o que merece selo).
// Curto e discreto: aparece no canto, some sozinho em 3 segundos e
// nao bloqueia toque nenhum (pointer-events-none).

import { useEffect, useRef, useState } from "react";
import { EVENTO_SALVO } from "@/lib/salvo";

export default function SeloSalvo() {
  const [rotulo, setRotulo] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function aoSalvar(e: Event) {
      const texto = (e as CustomEvent<{ rotulo?: string }>).detail?.rotulo;
      if (!texto) return;
      setRotulo(texto);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setRotulo(""), 3000);
    }
    window.addEventListener(EVENTO_SALVO, aoSalvar);
    return () => window.removeEventListener(EVENTO_SALVO, aoSalvar);
  }, []);

  if (!rotulo) return null;

  return (
    <div
      role="status"
      data-testid="selo-salvo"
      className="pointer-events-none fixed bottom-20 right-4 z-50 rounded-full bg-pine px-3.5 py-1.5 text-sm font-medium text-cream shadow-hero lg:bottom-6"
    >
      {rotulo}
    </div>
  );
}
