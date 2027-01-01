import type { InputHTMLAttributes } from 'react'
export default function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return <label className="block font-semibold">{label}<input {...props} className="input mt-1 font-normal" /></label>
}
