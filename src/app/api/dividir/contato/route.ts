import { NextRequest } from "next/server";
import { handle, readJson, requireHousehold, validate } from "@/lib/api";
import { contatoPessoaSchema } from "@/lib/schemas";
import { salvarContatoPessoa } from "@/lib/repo";

// Telefone e Pix de uma pessoa da divisao: o WhatsApp do acerto abre
// direto nela e o Pix dela entra na mensagem quando eu devo.
export async function POST(req: NextRequest) {
  return handle(async () => {
    const { householdId } = await requireHousehold();
    const body = validate(contatoPessoaSchema, await readJson(req));
    return salvarContatoPessoa(householdId, body);
  });
}
