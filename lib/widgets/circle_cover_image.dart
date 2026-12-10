import 'dart:convert';
import 'package:flutter/material.dart';

ImageProvider circleCoverImage(String cover) =>
    cover.startsWith('data:image/jpeg;base64,')
    ? MemoryImage(
        base64Decode(cover.substring('data:image/jpeg;base64,'.length)),
      )
    : NetworkImage(cover);
