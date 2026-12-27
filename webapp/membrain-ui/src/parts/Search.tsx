import { Input } from "@twodb/blocks";
import { Search } from "lucide-react";

export const SearchInput = ({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) => (
  <Input type="search" startIcon={<Search aria-hidden />} aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
);
