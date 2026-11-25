import React from 'react';

export default function AppLoading() {
  return (
    <div
      dir="rtl"
      className="min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6 text-slate-600"
    >
      <div className="w-9 h-9 rounded-full border-[3px] border-slate-200 border-t-sky-600 animate-spin" />
      <p className="text-sm font-bold text-slate-600">جاري تحميل الصفحة...</p>
    </div>
  );
}
