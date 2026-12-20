import { redirect } from 'next/navigation';

/** Now a tab of the settings; the old address still leads there. */
export default function UsdtGroupPage() {
  redirect('/manage/settings?tab=usdtGroup');
}
