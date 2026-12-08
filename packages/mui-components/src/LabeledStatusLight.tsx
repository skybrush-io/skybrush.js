import type React from 'react';

import Box, { type BoxProps } from '@mui/material/Box';
import Typography, { type TypographyProps } from '@mui/material/Typography';

import StatusLight, { type StatusLightProps } from './StatusLight.js';

export type LabeledStatusLightProps = Pick<
  StatusLightProps,
  'size' | 'status'
> &
  BoxProps & {
    children: React.ReactNode;
    color?: TypographyProps['color'];
    noWrap?: boolean;
    reversed?: boolean;
  };

const LabeledStatusLight = ({
  children,
  color = 'textPrimary',
  noWrap = true,
  reversed = false,
  size = 'normal',
  status,
  sx,
  ...rest
}: LabeledStatusLightProps) => {
  const padding = size === 'small' ? 1 : 2;
  const light = <StatusLight inline size={size} status={status} />;
  const label = (
    <Typography
      noWrap={noWrap}
      variant={size === 'small' ? 'body2' : 'body1'}
      color={color}
    >
      {children}
    </Typography>
  );

  return (
    <Box
      sx={{
        alignItems: 'center',
        flex: 1,
        display: 'flex',
        flexDirection: 'row',
        ...sx,
      }}
      {...rest}
    >
      {reversed ? <Box sx={{ pr: padding }}>{label}</Box> : light}
      {reversed ? light : <Box sx={{ pl: padding }}>{label}</Box>}
    </Box>
  );
};

export default LabeledStatusLight;
