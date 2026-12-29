// Aprovações pendentes em todas as conversas do próprio login (`/api/approvals`, só leitura).
import {call} from './mcpApi';

export type PendingApproval = {
  call_id: string;
  tool: string;
  agent: string;
  /** JSON completo dos argumentos; se `args_truncated`, só o prefixo até o teto de transporte. */
  args: string;
  /** Os argumentos passam do teto de transporte: decida pela conversa, onde estão inteiros. */
  args_truncated?: boolean;
  hint: string;
  ts: number | null;
  session_id: string;
  session_title: string;
  routine: string | null;
};

export const getApprovals = () => call<{approvals: PendingApproval[]}>('GET', '/api/approvals').then(r => r.approvals);
