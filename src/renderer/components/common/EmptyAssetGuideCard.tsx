import { FilePlus2 } from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { BrandMark } from '@renderer/components/common/BrandMark';

interface EmptyAssetGuideCardProps {
  title?: string;
  description: string;
}

/**
 * Friendly consumer onboarding card displayed when a single-file processing module has no selected asset.
 */
export function EmptyAssetGuideCard({
  title = '尚未导入或选择媒体文件',
  description
}: EmptyAssetGuideCardProps) {
  const openImportDialog = useWorkspaceStore((s) => s.openImportDialog);

  return (
    <div className="glass-panel !rounded-[16px] p-3">
      <div className="flex items-start gap-2.5">
        <BrandMark size={28} className="mt-0.5 shrink-0" />
        <div className="min-w-0 space-y-0.5">
          <div className="text-[12px] font-semibold text-ink">{title}</div>
          <p className="text-[11px] leading-relaxed text-ink-muted">{description}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => void openImportDialog()}
        className="pressable mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
      >
        <FilePlus2 className="h-3.5 w-3.5" />
        <span>导入媒体文件</span>
      </button>
    </div>
  );
}
