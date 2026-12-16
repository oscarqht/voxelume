import '../src/style.css'

export const metadata = { title: 'Voxelume · Schematic viewer', icons: { icon: '/mark.svg' } }
export const viewport = { themeColor: '#15181e', viewportFit: 'cover' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
