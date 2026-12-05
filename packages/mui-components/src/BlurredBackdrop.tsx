/**
 * @file Blurred, semi-transparent backdrop that covers the content area of
 * the application.
 */

import Box, { type BoxProps } from '@mui/material/Box';
import type { Theme } from '@mui/material/styles';

import { isThemeDark } from '@skybrush/app-theme-mui';

const style = {
  backdropFilter: 'blur(16px)',
  backgroundColor: (theme: Theme) =>
    isThemeDark(theme) ? 'rgba(0, 0, 0, 0.5)' : 'rgba(255, 255, 255, 0.5)',
  boxShadow: 'inset 0 16px 16px -16px rgba(0, 0, 0, 0.6)',
  position: 'absolute',
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
  zIndex: (theme: Theme) => theme.zIndex.drawer + 1,
  transition: (theme: Theme) =>
    theme.transitions.create(['opacity'], {
      duration: theme.transitions.duration.short,
    }),
} as const;

const closedStyle = {
  opacity: 0,
  pointerEvents: 'none',
} as const;

const openStyle = {
  opacity: 1,
  pointerEvents: 'auto',
} as const;

export type BlurredBackdropProps = {
  open: boolean;
} & BoxProps;

/**
 * Blurred, semi-transparent backdrop that covers its nearest positioned
 * ancestor, typically the content area of the application below the header.
 * It fades in and out, and blocks pointer events only while it is open.
 */
const BlurredBackdrop = ({ open, sx, ...rest }: BlurredBackdropProps) => (
  <Box
    aria-hidden={!open}
    sx={[
      style,
      open ? openStyle : closedStyle,
      ...(Array.isArray(sx) ? sx : [sx]),
    ]}
    {...rest}
  />
);

export default BlurredBackdrop;
