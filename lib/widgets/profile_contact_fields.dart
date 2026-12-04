import 'package:country_picker/country_picker.dart';
import 'package:flutter/material.dart';
import 'package:phone_numbers_parser/phone_numbers_parser.dart';

import '../theme/app_theme.dart';

final _countries = CountryService();

Country? profileCountry(BuildContext context, String? stored) {
  final raw = stored?.trim() ?? '';
  if (raw.isEmpty) return null;
  final code = _countries.findByCode(raw);
  if (code != null) return code;
  final name = raw.toLowerCase();
  for (final country in _countries.getAll()) {
    if (country.name.toLowerCase() == name ||
        country.getTranslatedName(context)?.toLowerCase() == name) {
      return country;
    }
  }
  return null;
}

void _chooseCountry(
  BuildContext context,
  Country? current,
  ValueChanged<Country> select, {
  bool dialCodes = false,
}) {
  showCountryPicker(
    context: context,
    useSafeArea: true,
    showPhoneCode: dialCodes,
    favorite: current == null ? null : [current.countryCode],
    countryListTheme: CountryListThemeData(
      bottomSheetHeight: MediaQuery.sizeOf(context).height * .65,
      bottomSheetWidth: 430,
      backgroundColor: AppColors.darkSurface,
      textStyle: const TextStyle(fontSize: 15, color: Colors.white),
      searchTextStyle: const TextStyle(color: Colors.white),
    ),
    onSelect: (country) {
      if (context.mounted) select(country);
    },
  );
}

InputDecoration sellerContactDecoration(BuildContext context, String label) {
  const labelStyle = TextStyle(
    fontSize: 13,
    color: Color(0xFFBDBDBD),
    fontWeight: FontWeight.normal,
  );
  const baseline = UnderlineInputBorder(
    borderSide: BorderSide(color: Colors.white24, width: 0.6),
  );
  final error = UnderlineInputBorder(
    borderSide: BorderSide(color: Theme.of(context).colorScheme.error),
  );
  return InputDecoration(
    labelText: label,
    labelStyle: labelStyle,
    floatingLabelStyle: labelStyle,
    filled: false,
    border: baseline,
    enabledBorder: baseline,
    focusedBorder: const UnderlineInputBorder(
      borderSide: BorderSide(color: Color(0xFF00FF94), width: 1.25),
    ),
    disabledBorder: baseline,
    errorBorder: error,
    focusedErrorBorder: error,
    isDense: true,
    contentPadding: const EdgeInsets.symmetric(vertical: 10),
    errorMaxLines: 2,
  );
}

class SellerCountryField extends StatelessWidget {
  const SellerCountryField({
    super.key,
    required this.value,
    required this.label,
    required this.onChanged,
  });

  final String value, label;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    final country = profileCountry(context, value);
    final name = country?.getTranslatedName(context) ?? country?.name ?? value;
    void open() => _chooseCountry(
      context,
      country,
      (selection) => onChanged?.call(selection.countryCode),
    );
    return TextFormField(
      key: ValueKey(name),
      initialValue: name,
      readOnly: true,
      enabled: onChanged != null,
      onTap: open,
      style: const TextStyle(fontSize: 14, color: Colors.white),
      validator: (_) => country == null ? label : null,
      decoration: sellerContactDecoration(context, label).copyWith(
        suffixIconConstraints: const BoxConstraints(minWidth: 24),
        suffixIcon: IconButton(
          tooltip: label,
          onPressed: onChanged == null ? null : open,
          padding: EdgeInsets.zero,
          constraints: const BoxConstraints(minWidth: 24, minHeight: 40),
          icon: const Icon(Icons.arrow_drop_down, size: 16),
        ),
      ),
    );
  }
}

PhoneNumber? _parse(String raw, {IsoCode? region}) {
  try {
    return PhoneNumber.parse(raw, destinationCountry: region);
  } on PhoneNumberException {
    return null;
  }
}

String? internationalSellerPhone(String input, String region) {
  final raw = input.trim();
  if (raw.isEmpty || !RegExp(r'^[+0-9\s()./-]+$').hasMatch(raw)) return null;
  final number = raw.startsWith('00') ? '+${raw.substring(2)}' : raw;
  final parsed = _parse(number, region: IsoCode.values.asNameMap()[region]);
  return parsed?.isValidLength() == true ? parsed!.international : null;
}

class SellerPhoneField extends StatefulWidget {
  const SellerPhoneField({
    super.key,
    required this.value,
    required this.countryCode,
    required this.defaultCountry,
    required this.label,
    required this.enabled,
    required this.onChanged,
    required this.validator,
  });

  final String value, defaultCountry, label;
  final String? countryCode;
  final bool enabled;
  final void Function(String number, String region) onChanged;
  final String? Function(String?) validator;

  @override
  State<SellerPhoneField> createState() => _SellerPhoneFieldState();
}

class _SellerPhoneFieldState extends State<SellerPhoneField> {
  final _national = TextEditingController();
  late Country _country;
  String get _prefix => '+${_country.phoneCode}';

  @override
  void initState() {
    super.initState();
    _country =
        _countries.findByCode(widget.countryCode) ??
        _countries.findByCode(widget.defaultCountry) ??
        Country.parse('DE');
    final raw = widget.value.trim();
    final international = _international(raw);
    final parsed = international == null ? null : _parse(international);
    if (parsed != null) {
      if (widget.countryCode == null ||
          !parsed.international.startsWith(_prefix)) {
        _country = _countries.findByCode(parsed.isoCode.name) ?? _country;
      }
    }
    _setText(
      parsed != null && parsed.international.startsWith(_prefix)
          ? parsed.international.substring(_prefix.length)
          : raw,
    );
  }

  @override
  void didUpdateWidget(SellerPhoneField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.defaultCountry != oldWidget.defaultCountry &&
        widget.countryCode == null &&
        _national.text.isEmpty) {
      _country = _countries.findByCode(widget.defaultCountry) ?? _country;
    }
  }

  static String? _international(String raw) {
    if (raw.startsWith('+')) return raw;
    if (raw.startsWith('00')) return '+${raw.substring(2)}';
    return null;
  }

  void _setText(String value) {
    if (_national.text != value) {
      _national.value = TextEditingValue(
        text: value,
        selection: TextSelection.collapsed(offset: value.length),
      );
    }
  }

  void _change(String input) {
    final raw = input.trim();
    final international = _international(raw);
    String number = raw;
    if (international != null) {
      final parsed = _parse(international);
      if (parsed != null && parsed.isValidLength()) {
        _country = _countries.findByCode(parsed.isoCode.name) ?? _country;
        number = parsed.international;
        if (number.startsWith(_prefix)) {
          _setText(number.substring(_prefix.length));
        }
      }
    }
    widget.onChanged(number, _country.countryCode);
  }

  @override
  void dispose() {
    _national.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return TextFormField(
      key: const ValueKey('phoneNational'),
      controller: _national,
      enabled: widget.enabled,
      onChanged: _change,
      validator: widget.validator,
      keyboardType: TextInputType.phone,
      textDirection: TextDirection.ltr,
      textInputAction: TextInputAction.next,
      style: const TextStyle(fontSize: 14, color: Colors.white),
      cursorColor: const Color(0xFF00FF94),
      autofillHints: const [AutofillHints.telephoneNumber],
      decoration: sellerContactDecoration(context, widget.label).copyWith(
        floatingLabelBehavior: FloatingLabelBehavior.always,
        prefixIconConstraints: const BoxConstraints(minHeight: 40),
        prefixIcon: Semantics(
          button: true,
          label: _country.getTranslatedName(context) ?? _country.name,
          child: InkWell(
            key: const ValueKey('phoneCountry'),
            onTap: !widget.enabled
                ? null
                : () => _chooseCountry(context, _country, (country) {
                    setState(() => _country = country);
                    _change(_national.text);
                  }, dialCodes: true),
            child: Padding(
              padding: const EdgeInsetsDirectional.only(end: 6),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    _country.flagEmoji,
                    style: const TextStyle(fontSize: 15),
                  ),
                  const SizedBox(width: 4),
                  Text(
                    _prefix,
                    textDirection: TextDirection.ltr,
                    style: const TextStyle(fontSize: 13),
                  ),
                  const Icon(Icons.arrow_drop_down, size: 16),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
