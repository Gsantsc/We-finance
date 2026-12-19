import "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      householdId: string | null;
      mustChangePassword: boolean;
      // Casa apagada na graca (2.2.0 Fatia 3a): householdId vem null
      // e o requireHousehold responde 404; a tela de entrada oferece
      // restaurar.
      casaApagada?: boolean;
    };
  }
}
