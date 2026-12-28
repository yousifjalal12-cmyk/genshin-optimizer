import { CardThemed } from '@genshin-optimizer/common/ui'
import DownloadIcon from '@mui/icons-material/Download'
import { Box, Button, CardContent, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

const url = process.env['NX_URL_ANDROID_APP']
/** The Android app shows this same site; Capacitor adds this global there */
const inApp = 'Capacitor' in window
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)

export default function DownloadAppCard() {
  const { t, i18n } = useTranslation('page_home')
  if (!url || inApp) return null
  return (
    <CardThemed>
      <CardContent
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 2,
        }}
      >
        <Box sx={{ flex: '1 1 300px' }} dir={i18n.dir()}>
          <Typography variant="h6">{t('app.title')}</Typography>
          {isIOS ? (
            <Typography variant="body2">{t('app.ios')}</Typography>
          ) : (
            <>
              <Typography variant="body2">{t('app.android')}</Typography>
              <Typography variant="body2" sx={{ opacity: 0.75 }}>
                {t('app.update')}
              </Typography>
            </>
          )}
        </Box>
        {!isIOS && (
          <Button
            component="a"
            href={url}
            variant="contained"
            color="success"
            startIcon={<DownloadIcon />}
          >
            {t('app.download')}
          </Button>
        )}
      </CardContent>
    </CardThemed>
  )
}
