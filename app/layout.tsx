import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Effectif Scraper',
  description: 'Scrape employee count from Telecontact',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  )
}
