import './globals.css';

export const metadata = {
  title: 'ScanGuard',
  description: 'Simple card deal scanner',
  manifest: '/manifest.json',
  themeColor: '#050505',
  viewport: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ScanGuard'
  }
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
