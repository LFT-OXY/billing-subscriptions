import { useInfiniteQuery } from '@tanstack/react-query';
import type { ReimbursementList } from '@shared/reimbursements.ts';
import { api } from './api';

export function useReimbursements(filters: string) {
  return useInfiniteQuery({
    queryKey: ['reimbursements', filters],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(filters);
      params.set('limit', '100');
      params.set('offset', String(pageParam));
      return api.get<ReimbursementList>(`/api/reimbursements?${params}`);
    },
    getNextPageParam: (last, _pages, offset) => last.hasMore ? offset + last.items.length : undefined,
  });
}
