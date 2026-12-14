// Aprovações pendentes em todas as conversas do próprio login (`/api/approvals`, só leitura).
import {call} from './mcpApi';

export type PendingApproval = {
  call_id: string;
  tool: string;
  agent: string;
  /** JSON dos argumentos (cortado em 2 mil caracteres). */
  args: string;
  hint: string;
  ts: number | null;
  session_id: string;
  session_title: string;
  routine: string | null;
};

export const getApprovals = () => call<{approvals: PendingApproval[]}>('GET', '/api/approvals').then(r => r.approvals);
