"""Browse and export the same published City records used by the map."""

import csv
import io
import json
from datetime import date
from xml.sax.saxutils import escape

from django.db import models
from django.db.models.functions import Cast, Substr, TruncDate
from django.http import StreamingHttpResponse
from rest_framework.response import Response
from rest_framework.views import APIView

from .municipal_source_fields import EDMONTON, convert_source_value, source_fields
from .municipal_sources import DATASETS
from .models import MunicipalSnapshot
from .permissions import HasPortalAccess
from .property_intelligence import record_summary

PAGE_SIZES = (25, 50, 100)


def column_kind(field):
    if isinstance(field, models.JSONField):
        return "geometry"
    if isinstance(field, models.DateTimeField):
        return "date"
    if isinstance(field, models.BooleanField):
        return "boolean"
    if isinstance(field, (models.FloatField, models.BigIntegerField)):
        return "number"
    return "text"


def apply_filters(queryset, params, fields):
    search = params.get("q", "").strip()[:150]
    if search:
        text_matches = [models.Q(**{f"{field.name}__icontains": search})
                        for field in fields.values() if column_kind(field) == "text"]
        queryset = queryset.filter(models.Q(*text_matches, _connector=models.Q.OR))
    for column, field in fields.items():
        value = params.get(f"filter_{column}", "").strip()[:150]
        if not value:
            continue
        kind = column_kind(field)
        if kind == "text":
            queryset = queryset.filter(**{f"{field.name}__icontains": value})
        elif kind == "date":
            queryset = queryset.alias(**{f"date_filter_{column}": TruncDate(field.name, tzinfo=EDMONTON)}).filter(
                **{f"date_filter_{column}": date.fromisoformat(value)},
            )
        elif kind in ("number", "boolean"):
            converted = convert_source_value(field, value)
            if converted is None:
                raise ValueError
            queryset = queryset.filter(**{field.name: converted})
    sort = params.get("sort", "")
    if sort:
        field = fields.get(sort.removeprefix("-"))
        if not field or column_kind(field) == "geometry":
            raise ValueError
        return queryset.order_by(("-" if sort.startswith("-") else "") + field.name, "pk")
    return queryset.order_by("pk")


def export_value(value):
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return value.isoformat() if hasattr(value, "isoformat") else value


def safe_csv(value):
    value = export_value(value)
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def export_csv(rows, columns):
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    yield "\ufeff"
    writer.writerow(columns)
    yield buffer.getvalue()
    for row in rows:
        buffer.seek(0)
        buffer.truncate(0)
        writer.writerow(map(safe_csv, row))
        yield buffer.getvalue()


def export_excel(rows, columns):
    yield '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>'
    yield '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'

    def line(values):
        cells = []
        for value in values:
            value = export_value(value)
            kind = "Number" if type(value) in (int, float) else "String"
            text = "".join(c for c in str(value if value is not None else "") if c in "\t\n\r" or ord(c) >= 32)
            cells.append(f'<Cell><Data ss:Type="{kind}">{escape(text)}</Data></Cell>')
        return "<Row>" + "".join(cells) + "</Row>"

    index = -1
    for index, row in enumerate(rows):
        if index % 65000 == 0:
            if index:
                yield "</Table></Worksheet>"
            yield f'<Worksheet ss:Name="Records {index // 65000 + 1}"><Table>'
            yield line(columns)
        yield line(row)
    if index < 0:
        yield '<Worksheet ss:Name="Records"><Table>' + line(columns)
    yield "</Table></Worksheet>"
    yield "</Workbook>"


class MunicipalExplorerView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request, key):
        dataset = DATASETS.get(key)
        if dataset is None:
            return Response({"detail": "Unknown dataset."}, status=404)
        fields = {field.column: field for field in source_fields(dataset.source_table)}
        columns = [{"id": name, "kind": column_kind(field)} for name, field in fields.items()]
        state = MunicipalSnapshot.objects.filter(dataset=key, generation__isnull=False).only("generation", "rows", "imported_at").first()
        rows = (dataset.source_table.objects.filter(atlas_record__generation=state.generation)
                if state else dataset.source_table.objects.none())
        params = request.query_params
        try:
            page = int(params.get("page", 1))
            size = int(params.get("size", 25))
            if not 1 <= page <= 1000000 or size not in PAGE_SIZES:
                raise ValueError
            record_id = params.get("record")
            if record_id:
                rows = rows.filter(pk=int(record_id))
            rows = apply_filters(rows, params, fields)
            selected = params["columns"].split(",") if params.get("columns") else list(fields)
            if not selected or len(set(selected)) != len(selected) or not all(name in fields for name in selected):
                raise ValueError
        except (ValueError, OverflowError):
            return Response({"detail": "Invalid table filters or sorting."}, status=400)

        export = params.get("export")
        if export in ("csv", "excel"):
            values = rows.values_list(*(fields[name].name for name in selected)).iterator(chunk_size=500)
            if export == "csv":
                response = StreamingHttpResponse(export_csv(values, selected), content_type="text/csv; charset=utf-8")
                extension = "csv"
            else:
                response = StreamingHttpResponse(export_excel(values, selected), content_type="application/vnd.ms-excel")
                extension = "xml"
            response["Content-Disposition"] = f'attachment; filename="atlas-{key}.{extension}"'
            return response

        start = (page - 1) * size
        internal_fields = ("address", "label", "neighbourhood", "category", "status", "record_date", "amount", "south", "north", "west", "east")
        previews = {
            name: f"preview_{name}" for name in selected
            if not record_id and isinstance(fields[name], models.JSONField)
        }
        if previews:
            rows = rows.annotate(**{
                alias: Substr(Cast(fields[name].name, models.TextField()), 1, 141)
                for name, alias in previews.items()
            })
        page_rows = list(rows.select_related("atlas_record").only(
            "atlas_record", *(fields[name].name for name in selected if name not in previews),
            *(f"atlas_record__{name}" for name in internal_fields),
        )[start:start + size + 1])
        results = []
        for row in page_rows[:size]:
            record = row.atlas_record
            center = None
            if None not in (record.south, record.north, record.west, record.east):
                center = [(record.south + record.north) / 2, (record.west + record.east) / 2]
                if key == "requests":
                    center = [round(value, 2) for value in center]
            results.append({
                "record": {**record_summary(record), "center": center, "source": key},
                "values": {name: getattr(row, previews.get(name, fields[name].name)) for name in selected},
            })
        return Response({
            "columns": columns, "results": results, "page": page, "has_next": len(page_rows) > size,
            "source_rows": state.rows if state else None, "imported_at": state.imported_at if state else None,
        })
