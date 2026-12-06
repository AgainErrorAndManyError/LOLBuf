import { Skeleton } from '../../components/misc';

/** Пока матч грузится: те же две таблицы по пять строк и блок итогов между ними — раскрытие не прыгает по высоте. */
export function MatchDetailsSkeleton() {
  return (
    <div className="animate-pulse py-1" aria-busy aria-label="Загружаем подробности матча">
      <TeamSkeleton />
      <Skeleton className="my-2 h-[92px] rounded-none" />
      <TeamSkeleton />
    </div>
  );
}

function TeamSkeleton() {
  return (
    <div className="px-4">
      <div className="flex h-8 items-center">
        <Skeleton className="h-3 w-44" />
      </div>
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex h-12 items-center gap-2">
          <Skeleton className="size-[34px] shrink-0 rounded-[8px]" />
          <Skeleton className="size-[34px] shrink-0 rounded-[4px]" />
          <div className="ml-1 min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3 w-32 max-w-full" />
            <Skeleton className="h-2.5 w-20" />
          </div>
          <Skeleton className="h-3 w-16 shrink-0" />
          <div className="w-[150px] shrink-0 space-y-1.5">
            <Skeleton className="h-2 w-full" />
            <Skeleton className="h-2 w-3/4" />
          </div>
          <Skeleton className="hidden h-3 w-10 shrink-0 sm:block" />
          <Skeleton className="h-[22px] w-[150px] shrink-0" />
        </div>
      ))}
    </div>
  );
}
