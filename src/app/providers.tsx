"use client";

import { SessionProvider } from "next-auth/react";
import TravaApp from "@/components/TravaApp";

export default function Providers({ children }: { children: React.ReactNode }) {
  // refetchOnWindowFocus desligado: voltar ao app disparava
  // /api/auth/session (consulta ao banco) disputando com a
  // revalidacao da tela; a sessao continua conferida no servidor em
  // toda rota de API, entao revogacao nao depende deste refetch.
  return (
    <SessionProvider refetchOnWindowFocus={false}>
      <TravaApp>{children}</TravaApp>
    </SessionProvider>
  );
}
