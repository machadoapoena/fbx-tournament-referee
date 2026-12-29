import { resolveFlagComponent, type BRStateUF } from 'br-state-flags';

interface BrStateFlagCircleProps {
  uf: BRStateUF;
}

export function BrStateFlagCircle({ uf }: BrStateFlagCircleProps) {
  const resolved = resolveFlagComponent(uf);
  if (!resolved) return null;

  const FlagComponent = resolved.component;
  return (
    <FlagComponent
      viewBox={resolved.viewBox}
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className="w-full h-full block"
    />
  );
}

export default BrStateFlagCircle;
