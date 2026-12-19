import { describe, expect, it } from "vitest";
import {
  DIAS_GRACA,
  GRACA_MS,
  JANELA_BACKUP_MS,
  MENSAGEM_CONFIRMACAO_INVALIDA,
  backupValido,
  dentroDaGraca,
  expiraEmGraca,
} from "@/lib/apagarDados";

// Regras puras da trava do "apagar dados" (2.2.0 Fatia 3a): janela do
// backup, janela de graca e a mensagem generica. A integracao com o
// banco (contagens reais, restaurar identico, purge) roda na prova
// descartavel scripts/prova-3a-descartavel.mjs.

const AGORA = new Date("2026-12-19T20:00:00.000Z").getTime();

describe("backupValido", () => {
  it("sem backup baixado, invalido", () => {
    expect(backupValido(null, AGORA)).toBe(false);
    expect(backupValido(undefined, AGORA)).toBe(false);
    expect(backupValido("nao-e-data", AGORA)).toBe(false);
  });

  it("baixado agora, valido", () => {
    expect(backupValido(new Date(AGORA).toISOString(), AGORA)).toBe(true);
  });

  it("baixado dentro da janela de 60 minutos, valido", () => {
    const baixado = new Date(AGORA - JANELA_BACKUP_MS + 1000).toISOString();
    expect(backupValido(baixado, AGORA)).toBe(true);
  });

  it("baixado ha mais de 60 minutos, invalido (baixa de novo)", () => {
    const baixado = new Date(AGORA - JANELA_BACKUP_MS - 1000).toISOString();
    expect(backupValido(baixado, AGORA)).toBe(false);
  });

  it("carimbo segundos no futuro (skew de relogio) vale; muito no futuro, nao", () => {
    expect(backupValido(new Date(AGORA + 60_000).toISOString(), AGORA)).toBe(true);
    expect(backupValido(new Date(AGORA + JANELA_BACKUP_MS + 1000).toISOString(), AGORA)).toBe(false);
  });
});

describe("graca de 30 dias", () => {
  it("expira exatamente 30 dias depois de apagar", () => {
    expect(DIAS_GRACA).toBe(30);
    expect(expiraEmGraca(AGORA)).toBe(new Date(AGORA + GRACA_MS).toISOString());
  });

  it("dentro da graca ate o instante de expirar", () => {
    const expira = expiraEmGraca(AGORA);
    expect(dentroDaGraca(expira, AGORA)).toBe(true);
    expect(dentroDaGraca(expira, AGORA + GRACA_MS - 1)).toBe(true);
    expect(dentroDaGraca(expira, AGORA + GRACA_MS)).toBe(false);
    expect(dentroDaGraca(expira, AGORA + GRACA_MS + 1000)).toBe(false);
    expect(dentroDaGraca(null, AGORA)).toBe(false);
  });
});

describe("mensagem generica", () => {
  it("nao revela se errou o nome ou a senha", () => {
    expect(MENSAGEM_CONFIRMACAO_INVALIDA).toContain("Nome da casa ou senha");
    expect(MENSAGEM_CONFIRMACAO_INVALIDA).toContain("Nada foi apagado");
  });
});
